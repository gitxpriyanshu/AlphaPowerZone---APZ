import { z } from 'zod';
import { Audience } from '@prisma/client';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';

const cell = z.string().trim().max(30, 'Keep each cell to 30 characters');

export const sizeChartSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the chart a name').max(80),
    categoryId: z.string().optional().nullable().transform((v) => v || null),
    brandId: z.string().optional().nullable().transform((v) => v || null),
    audience: z.nativeEnum(Audience).optional().nullable().or(z.literal('').transform(() => null)).transform((v) => v || null),
    unit: z.enum(['cm', 'in']).default('cm'),
    columns: z.array(cell.min(1, 'Column headings cannot be empty')).min(1, 'Add at least one column').max(8, 'At most 8 columns'),
    measureColumns: z.array(z.number().int().min(0)).max(8).default([]),
    rows: z.array(z.array(cell)).min(1, 'Add at least one row').max(40, 'At most 40 rows'),
    howToMeasure: z.string().trim().max(1500).optional().nullable().transform((v) => v || null),
    note: z.string().trim().max(300).optional().nullable().transform((v) => v || null),
  })
  .superRefine((c, ctx) => {
    if (c.rows.some((r) => r.length !== c.columns.length)) {
      ctx.addIssue({ code: 'custom', path: ['rows'], message: 'Every row needs one cell per column' });
    }
    if (c.rows.some((r) => !r[0])) {
      ctx.addIssue({ code: 'custom', path: ['rows'], message: 'The first cell of every row (the size) is needed' });
    }
    if (c.measureColumns.some((i) => i >= c.columns.length || i === 0)) {
      ctx.addIssue({ code: 'custom', path: ['measureColumns'], message: 'Measurement columns must be real columns after the size' });
    }
  });
export type SizeChartInput = z.infer<typeof sizeChartSchema>;

/** What shoppers see. */
const publicSelect = {
  id: true,
  name: true,
  unit: true,
  columns: true,
  measureColumns: true,
  rows: true,
  howToMeasure: true,
  note: true,
} as const;

/** A category + brand + audience has one chart, so the product page never has to guess. */
const assertFree = async (input: SizeChartInput, exceptId?: string) => {
  if (!input.categoryId) return;
  const clash = await prisma.sizeChart.findFirst({
    where: { categoryId: input.categoryId, brandId: input.brandId, audience: input.audience, ...(exceptId && { id: { not: exceptId } }) },
    select: { name: true },
  });
  if (clash) {
    const scope = ['category', input.brandId && 'brand', input.audience && 'audience'].filter(Boolean).join(', ');
    throw new ApiError(409, `"${clash.name}" is already the chart for this ${scope}. Edit that one instead.`);
  }
};

const assertRefs = async (input: SizeChartInput) => {
  if (input.categoryId && !(await prisma.category.findUnique({ where: { id: input.categoryId }, select: { id: true } }))) {
    throw new ApiError(400, 'That category no longer exists');
  }
  if (input.brandId && !(await prisma.brand.findUnique({ where: { id: input.brandId }, select: { id: true } }))) {
    throw new ApiError(400, 'That brand no longer exists');
  }
  if (input.brandId && !input.categoryId) throw new ApiError(400, 'Pick the category too when choosing a brand');
};

const toData = (input: SizeChartInput) => ({
  ...input,
  // Keep the column list tidy: unique, sorted.
  measureColumns: [...new Set(input.measureColumns)].sort((a, b) => a - b),
});

export const sizeChartService = {
  list: () =>
    prisma.sizeChart.findMany({
      orderBy: { name: 'asc' },
      take: 200,
      include: {
        category: { select: { id: true, name: true } },
        brand: { select: { id: true, name: true } },
        _count: { select: { products: true } },
      },
    }),

  create: async (input: SizeChartInput) => {
    await assertRefs(input);
    await assertFree(input);
    return prisma.sizeChart.create({ data: toData(input) });
  },

  update: async (id: string, input: SizeChartInput) => {
    if (!(await prisma.sizeChart.findUnique({ where: { id }, select: { id: true } }))) throw new ApiError(404, 'Size chart not found');
    await assertRefs(input);
    await assertFree(input, id);
    return prisma.sizeChart.update({ where: { id }, data: toData(input) });
  },

  /** Products that picked it go back to their category's chart. */
  remove: async (id: string) => {
    const { count } = await prisma.sizeChart.deleteMany({ where: { id } });
    if (!count) throw new ApiError(404, 'Size chart not found');
  },

  /**
   * The chart for a product: its own pick, else the best chart for its category, then its parent
   * category. Within a category, a chart for the product's brand beats an any-brand chart, and a
   * chart for its audience (e.g. kids) beats an anyone chart. Null when there is none.
   */
  forProduct: async (p: { sizeChartId: string | null; categoryId: string | null; brandId: string | null; audience?: Audience | null }) => {
    if (p.sizeChartId) {
      const own = await prisma.sizeChart.findUnique({ where: { id: p.sizeChartId }, select: publicSelect });
      if (own) return own;
    }
    if (!p.categoryId) return null;
    const category = await prisma.category.findUnique({ where: { id: p.categoryId }, select: { parentId: true } });
    const categoryIds = [p.categoryId, ...(category?.parentId ? [category.parentId] : [])];
    const charts = await prisma.sizeChart.findMany({
      where: {
        categoryId: { in: categoryIds },
        AND: [
          { OR: [{ brandId: null }, ...(p.brandId ? [{ brandId: p.brandId }] : [])] },
          { OR: [{ audience: null }, ...(p.audience ? [{ audience: p.audience }] : [])] },
        ],
      },
      select: { ...publicSelect, categoryId: true, brandId: true, audience: true },
    });
    const rank = (c: { categoryId: string | null; brandId: string | null; audience: Audience | null }) =>
      categoryIds.indexOf(c.categoryId as string) * 4 + (c.brandId ? 0 : 2) + (c.audience ? 0 : 1);
    const best = charts.sort((a, b) => rank(a) - rank(b))[0];
    if (!best) return null;
    const { categoryId: _c, brandId: _b, audience: _a, ...chart } = best;
    return chart;
  },
};
