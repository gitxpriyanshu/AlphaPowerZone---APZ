import crypto from 'crypto';
import { z } from 'zod';
import prisma from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Server copy of a logged-in customer's cart. The phone/browser cart stays the source of truth
 * while shopping; it is saved here (debounced) so it follows the customer to other devices and
 * so we can send a reminder if they leave without ordering.
 */

export const MAX_QTY_PER_LINE = 10;
const MAX_LINES = 50;

export const cartSchema = z.object({
  body: z.object({
    items: z
      .array(z.object({ variantId: z.string().min(1).max(40), qty: z.coerce.number().int().min(1).max(MAX_QTY_PER_LINE) }))
      .max(MAX_LINES, 'Too many items in cart'),
  }),
});

const lineSelect = {
  qty: true,
  updatedAt: true,
  variant: {
    select: { id: true, productId: true, sku: true, size: true, color: true, flavor: true, weight: true, price: true, comparePrice: true, stock: true, images: true, isActive: true, position: true },
  },
  product: {
    select: {
      id: true, name: true, slug: true, description: true, price: true, comparePrice: true, images: true, stock: true, isActive: true,
      avgRating: true, reviewCount: true, tags: true, createdAt: true, updatedAt: true,
      category: { select: { id: true, name: true, slug: true, parentId: true } },
      brand: { select: { id: true, name: true, slug: true, logo: true } },
      variants: {
        where: { isActive: true },
        orderBy: { position: 'asc' as const },
        select: { id: true, productId: true, sku: true, size: true, color: true, flavor: true, weight: true, price: true, comparePrice: true, stock: true, images: true, isActive: true, position: true },
      },
    },
  },
} as const;

/** Cart lines in the same shape the frontend cart uses: { product, variant, quantity }. */
export const getCart = async (userId: string) => {
  const rows = await prisma.cartItem.findMany({ where: { userId }, select: lineSelect, orderBy: { createdAt: 'asc' } });
  return rows
    .filter((r) => r.product.isActive && r.variant.isActive)
    .map((r) => ({ product: r.product, variant: r.variant, quantity: r.qty }));
};

const signature = (lines: { variantId: string; qty: number }[]) =>
  lines.map((l) => `${l.variantId}:${l.qty}`).sort().join('|');

/**
 * Replace the saved cart with the browser's cart. Only a real change (items or quantities)
 * restarts the reminder clock; re-sending the same cart after a page reload does not.
 */
export const replaceCart = async (userId: string, items: { variantId: string; qty: number }[]) => {
  // Merge duplicate variants (shouldn't happen, but never trust the client).
  const merged = new Map<string, number>();
  for (const i of items) merged.set(i.variantId, Math.min(MAX_QTY_PER_LINE, (merged.get(i.variantId) || 0) + i.qty));

  const variants = merged.size
    ? await prisma.productVariant.findMany({
        where: { id: { in: [...merged.keys()] }, isActive: true, product: { isActive: true } },
        select: { id: true, productId: true },
      })
    : [];
  const lines = variants.map((v) => ({ variantId: v.id, productId: v.productId, qty: merged.get(v.id)! }));

  const before = await prisma.cartItem.findMany({ where: { userId }, select: { variantId: true, qty: true } });
  const changed = signature(before) !== signature(lines);
  if (!changed) return { changed: false, count: lines.length };

  await prisma.$transaction([
    prisma.cartItem.deleteMany({ where: { userId, variantId: { notIn: lines.map((l) => l.variantId) } } }),
    ...lines.map((l) =>
      prisma.cartItem.upsert({
        where: { userId_variantId: { userId, variantId: l.variantId } },
        create: { userId, productId: l.productId, variantId: l.variantId, qty: l.qty },
        update: { qty: l.qty },
      })
    ),
    prisma.user.update({ where: { id: userId }, data: { cartUpdatedAt: lines.length ? new Date() : null } }),
  ]);
  return { changed: true, count: lines.length };
};

/* ------------------------------ preferences ------------------------------ */

export const preferencesSchema = z.object({
  body: z.object({
    emailCartReminders: z.boolean().optional(),
    emailReorderReminders: z.boolean().optional(),
    whatsappOffers: z.boolean().optional(),
  }),
});

export const getPreferences = async (userId: string) => {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { emailCartReminders: true, emailReorderReminders: true, whatsappOffers: true, mobile: true },
  });
  if (!u) throw new ApiError(404, 'User not found');
  return { emailCartReminders: u.emailCartReminders, emailReorderReminders: u.emailReorderReminders, whatsappOffers: u.whatsappOffers, hasMobile: !!u.mobile };
};

export const updatePreferences = async (
  userId: string,
  data: { emailCartReminders?: boolean; emailReorderReminders?: boolean; whatsappOffers?: boolean }
) => {
  await prisma.user.update({ where: { id: userId }, data });
  return getPreferences(userId);
};

/* ------------------------- one-click unsubscribe ------------------------- */

/** Which reminder emails a link switches off. */
export type ReminderKind = 'cart' | 'reorder';

export const unsubscribeToken = (userId: string, kind: ReminderKind = 'cart') =>
  crypto.createHmac('sha256', env.JWT_SECRET).update(`${kind}-reminder-unsub|${userId}`).digest('hex').slice(0, 32);

/** Turn off cart (or reorder) reminder emails from the link in the email (no login; the link is signed). */
export const unsubscribe = async (userId: string, token: string, kind: ReminderKind = 'cart') => {
  const a = Buffer.from(String(token || ''));
  const b = Buffer.from(unsubscribeToken(String(userId || ''), kind));
  if (!userId || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new ApiError(404, 'This link is not valid');
  const data = kind === 'reorder' ? { emailReorderReminders: false } : { emailCartReminders: false };
  const { count } = await prisma.user.updateMany({ where: { id: userId }, data });
  if (!count) throw new ApiError(404, 'This link is not valid');
};
