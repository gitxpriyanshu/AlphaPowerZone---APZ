import { z } from 'zod';
import { Prisma, QuestionStatus } from '@prisma/client';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { sendEmail, emailLayout, escapeHtml, logNotification } from './notification.service.js';
import { siteUrl } from './seo.service.js';

/** Waiting questions one customer may have at once, and new questions per day. */
const MAX_PENDING = 5;
const MAX_PER_DAY = 10;

export const askSchema = z.object({
  body: z.object({
    question: z
      .string()
      .trim()
      .min(10, 'Please write the full question (at least 10 characters)')
      .max(500, 'Keep the question under 500 characters'),
  }),
});

export const answerSchema = z.object({
  body: z
    .object({
      answer: z.string().trim().min(2, 'Write an answer').max(2000).optional(),
      status: z.enum(['ANSWERED', 'HIDDEN']).optional(),
    })
    .refine((b) => b.answer || b.status, 'Write an answer or hide the question'),
});

const paging = (q: any, dflt: number, max: number) => {
  const take = Math.min(max, Math.max(1, parseInt(String(q.limit ?? dflt)) || dflt));
  const page = Math.max(1, parseInt(String(q.page ?? 1)) || 1);
  return { take, skip: (page - 1) * take, page };
};

const firstName = (name?: string | null) => (name || '').trim().split(/\s+/)[0] || 'Customer';

/** Words of the search box; every word must appear in the question or answer. */
const searchWhere = (q: unknown): Prisma.ProductQuestionWhereInput => {
  const words = String(q || '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return {};
  return {
    AND: words.map((w) => ({
      OR: [{ question: { contains: w, mode: 'insensitive' as const } }, { answer: { contains: w, mode: 'insensitive' as const } }],
    })),
  };
};

/** Email the customer that their question has an answer. Never fails the request. */
const emailAnswer = async (questionId: string) => {
  const q = await prisma.productQuestion.findUnique({
    where: { id: questionId },
    include: { user: { select: { name: true, email: true } }, product: { select: { name: true, slug: true } } },
  });
  if (!q?.user.email || !q.answer) return;
  const link = `${siteUrl()}/product/${q.product.slug}#questions`;
  const html = emailLayout(
    'Your question has an answer',
    `<p>Hi ${escapeHtml(firstName(q.user.name))},</p>
<p>You asked about <b>${escapeHtml(q.product.name)}</b>:</p>
<p style="background:#f5f5f5;padding:12px;border-radius:8px">${escapeHtml(q.question)}</p>
<p><b>Our answer:</b></p>
<p style="background:#f5f5f5;padding:12px;border-radius:8px">${escapeHtml(q.answer)}</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#C8A96E;color:#111;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">See the product</a></p>`
  );
  try {
    const status = await sendEmail(q.user.email, `Answer: ${q.product.name}`.slice(0, 120), html);
    await logNotification({ template: 'QUESTION_ANSWERED', recipient: q.user.email, status });
  } catch (e: any) {
    console.error('[questions] answer email failed:', e?.message);
    await logNotification({ template: 'QUESTION_ANSWERED', recipient: q.user.email, status: 'FAILED', error: String(e?.message || e).slice(0, 500) });
  }
};

export const questionService = {
  /** Answered questions for the product page, newest answers first. */
  listPublic: async (productId: string, query: any) => {
    const { take, skip, page } = paging(query, 5, 20);
    const where: Prisma.ProductQuestionWhereInput = { productId, status: 'ANSWERED', ...searchWhere(query.q) };
    const [rows, total] = await Promise.all([
      prisma.productQuestion.findMany({
        where,
        orderBy: [{ answeredAt: 'desc' }, { id: 'desc' }],
        take,
        skip,
        select: { id: true, question: true, answer: true, answeredAt: true, createdAt: true, user: { select: { name: true } } },
      }),
      prisma.productQuestion.count({ where }),
    ]);
    return {
      questions: rows.map(({ user, ...r }) => ({ ...r, askedBy: firstName(user.name) })),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / take)),
    };
  },

  /** The customer's own questions on this product, including ones still waiting. */
  listMine: (userId: string, productId: string) =>
    prisma.productQuestion.findMany({
      where: { userId, productId, status: { not: 'HIDDEN' } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, question: true, answer: true, status: true, answeredAt: true, createdAt: true },
    }),

  ask: async (userId: string, productId: string, question: string) => {
    const product = await prisma.product.findUnique({ where: { id: productId }, select: { isActive: true } });
    if (!product?.isActive) throw new ApiError(404, 'Product not found');

    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [pending, today, same] = await Promise.all([
      prisma.productQuestion.count({ where: { userId, status: 'PENDING' } }),
      prisma.productQuestion.count({ where: { userId, createdAt: { gte: dayAgo } } }),
      prisma.productQuestion.findFirst({
        where: { userId, productId, question: { equals: question, mode: 'insensitive' }, status: { not: 'HIDDEN' } },
        select: { id: true },
      }),
    ]);
    if (same) throw new ApiError(409, 'You have already asked this question.');
    if (pending >= MAX_PENDING) throw new ApiError(429, `You have ${pending} questions waiting for an answer. Please wait for those first.`);
    if (today >= MAX_PER_DAY) throw new ApiError(429, 'You have asked a lot of questions today. Please try again tomorrow.');

    return prisma.productQuestion.create({
      data: { userId, productId, question },
      select: { id: true, question: true, answer: true, status: true, answeredAt: true, createdAt: true },
    });
  },

  /** Customers can take back a question until it is answered. */
  removeMine: async (userId: string, id: string) => {
    const { count } = await prisma.productQuestion.deleteMany({ where: { id, userId, status: 'PENDING' } });
    if (!count) throw new ApiError(404, 'Question not found, or it already has an answer');
  },

  /** Staff list: waiting first by default, searchable by question, product or customer. */
  listAdmin: async (query: any) => {
    const { take, skip, page } = paging(query, 20, 100);
    const status = ['PENDING', 'ANSWERED', 'HIDDEN'].includes(query.status) ? (query.status as QuestionStatus) : 'PENDING';
    const q = String(query.q || '').trim();
    const where: Prisma.ProductQuestionWhereInput = {
      status,
      ...(q && {
        OR: [
          { question: { contains: q, mode: 'insensitive' } },
          { product: { name: { contains: q, mode: 'insensitive' } } },
          { user: { name: { contains: q, mode: 'insensitive' } } },
          { user: { email: { contains: q, mode: 'insensitive' } } },
        ],
      }),
    };
    const [rows, total, counts] = await Promise.all([
      prisma.productQuestion.findMany({
        where,
        // Oldest waiting question first, so nobody waits forever; latest first for the others.
        orderBy: status === 'PENDING' ? [{ createdAt: 'asc' }, { id: 'asc' }] : [{ answeredAt: 'desc' }, { createdAt: 'desc' }],
        take,
        skip,
        include: {
          product: { select: { id: true, name: true, slug: true, images: true } },
          user: { select: { name: true, email: true } },
        },
      }),
      prisma.productQuestion.count({ where }),
      prisma.productQuestion.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const statusCounts = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
    return {
      questions: rows.map((r) => ({ ...r, product: { ...r.product, image: r.product.images[0] || null, images: undefined } })),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / take)),
      statusCounts: { PENDING: 0, ANSWERED: 0, HIDDEN: 0, ...statusCounts },
    };
  },

  pendingCount: () => prisma.productQuestion.count({ where: { status: 'PENDING' } }),

  /** Answer (or edit the answer), or hide. The customer is emailed the first time it is answered. */
  answer: async (id: string, staffId: string | undefined, input: { answer?: string; status?: 'ANSWERED' | 'HIDDEN' }) => {
    const existing = await prisma.productQuestion.findUnique({ where: { id }, select: { status: true, answer: true, answeredAt: true } });
    if (!existing) throw new ApiError(404, 'Question not found');
    const status = input.status ?? 'ANSWERED';
    const answer = input.answer ?? existing.answer;
    if (status === 'ANSWERED' && !answer) throw new ApiError(400, 'Write an answer first');

    const firstAnswer = status === 'ANSWERED' && !existing.answeredAt;
    const updated = await prisma.productQuestion.update({
      where: { id },
      data: {
        status,
        ...(input.answer !== undefined && { answer: input.answer }),
        ...(status === 'ANSWERED' && { answeredById: staffId ?? null, ...(firstAnswer && { answeredAt: new Date() }) }),
      },
    });
    if (firstAnswer) void emailAnswer(id);
    return updated;
  },

  removeAdmin: async (id: string) => {
    const { count } = await prisma.productQuestion.deleteMany({ where: { id } });
    if (!count) throw new ApiError(404, 'Question not found');
  },
};
