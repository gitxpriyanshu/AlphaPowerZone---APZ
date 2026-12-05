import { Prisma } from '@prisma/client';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Saved AI fitness plans, and the in-stock APZ products that match the supplements a plan suggests.
 * Products are looked up fresh every time a plan is opened, so prices and stock are always current.
 */

/** Keep this many plans per customer (older ones are deleted). */
const MAX_PLANS = 10;

const INPUT_KEYS = [
  'height_cm', 'weight_kg', 'age', 'gender', 'goal', 'workout_days_per_week', 'activity_level', 'diet_type',
  'health_conditions', 'fitness_experience', 'preferred_workout_type', 'available_equipment', 'workout_time', 'workout_specific_time',
] as const;

const pickInput = (body: Record<string, unknown>) =>
  Object.fromEntries(INPUT_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]])) as Prisma.InputJsonObject;

export const savePlan = async (userId: string, body: Record<string, unknown>, result: { metrics: unknown; plan: unknown }) => {
  const input = pickInput(body);
  const saved = await prisma.fitnessPlan.create({
    data: {
      userId,
      goal: String(input.goal || 'general').slice(0, 40),
      input,
      metrics: result.metrics as Prisma.InputJsonValue,
      plan: result.plan as Prisma.InputJsonValue,
    },
    select: { id: true, createdAt: true },
  });
  // Trim old plans so one customer can't grow the table without limit.
  const old = await prisma.fitnessPlan.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    skip: MAX_PLANS,
    select: { id: true },
  });
  if (old.length) await prisma.fitnessPlan.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  return saved;
};

export const listPlans = async (userId: string) => {
  const plans = await prisma.fitnessPlan.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, goal: true, metrics: true, createdAt: true },
  });
  return plans.map((p) => {
    const m = (p.metrics || {}) as Record<string, unknown>;
    return { id: p.id, goal: p.goal, createdAt: p.createdAt, caloriesTarget: m.calories_target ?? null, proteinG: m.protein_g ?? null, bmi: m.bmi ?? null };
  });
};

export const getPlan = async (userId: string, id: string) => {
  const plan =
    id === 'latest'
      ? await prisma.fitnessPlan.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } })
      : await prisma.fitnessPlan.findFirst({ where: { id, userId } });
  if (!plan) throw new ApiError(404, 'Plan not found');
  const supplements = ((plan.plan as any)?.supplements || []) as { name?: string }[];
  const dietType = String((plan.input as any)?.diet_type || '');
  return {
    planId: plan.id,
    createdAt: plan.createdAt,
    input: plan.input,
    metrics: plan.metrics,
    plan: plan.plan,
    products: await productsForSupplements(supplements, dietType),
  };
};

export const deletePlan = async (userId: string, id: string) => {
  const { count } = await prisma.fitnessPlan.deleteMany({ where: { id, userId } });
  if (!count) throw new ApiError(404, 'Plan not found');
};

/* ------------------------- supplement → products ------------------------- */

/** What to search the catalog for, given the supplement name the AI wrote. */
const RULES: [RegExp, string[]][] = [
  [/whey/, ['whey']],
  [/casein/, ['casein']],
  [/(plant|vegan|pea|soy)\s*protein/, ['plant protein', 'vegan protein', 'soy protein', 'pea protein']],
  [/mass|gainer/, ['gainer']],
  [/protein/, ['protein']],
  [/creatine/, ['creatine']],
  [/multi-?\s?vitamin/, ['multivitamin', 'multi vitamin']],
  [/omega|fish\s*oil/, ['fish oil', 'omega']],
  [/bcaa|eaa|amino/, ['bcaa', 'eaa', 'amino']],
  [/pre-?\s?workout|caffeine/, ['pre-workout', 'pre workout']],
  [/glutamine/, ['glutamine']],
  [/electrolyte/, ['electrolyte']],
  [/vitamin\s*d/, ['vitamin d']],
  [/zma|zinc|magnesium/, ['zma', 'magnesium', 'zinc']],
  [/ashwagandha/, ['ashwagandha']],
  [/carnitine|fat\s*burner/, ['carnitine', 'fat burner']],
  [/collagen/, ['collagen']],
  [/peanut\s*butter/, ['peanut butter']],
  [/oats/, ['oats']],
];

/** Not suitable for a vegan diet. */
const NOT_VEGAN = /whey|casein|fish|omega|collagen|egg|gelatin/i;

export const searchTermsFor = (supplementName: string) => {
  const name = supplementName.toLowerCase();
  for (const [re, terms] of RULES) if (re.test(name)) return terms;
  // Unknown supplement: use the first words of the name ("Beta Alanine (3g)" → "beta alanine").
  const plain = name.split(/[(,/]/)[0].trim().split(/\s+/).slice(0, 2).join(' ');
  return plain.length >= 3 ? [plain] : [];
};

const productSelect = {
  id: true, name: true, slug: true, description: true, price: true, comparePrice: true, images: true, stock: true,
  avgRating: true, reviewCount: true, tags: true, isFeatured: true, createdAt: true, updatedAt: true,
  category: { select: { id: true, name: true, slug: true, parentId: true } },
  brand: { select: { id: true, name: true, slug: true, logo: true } },
  variants: {
    where: { isActive: true },
    orderBy: { position: 'asc' as const },
    // No buying price here: this goes to customers.
    select: { id: true, productId: true, sku: true, size: true, color: true, flavor: true, weight: true, price: true, comparePrice: true, stock: true, images: true, isActive: true, position: true },
  },
} satisfies Prisma.ProductSelect;

/** Up to 2 in-stock products per supplement, keyed by the supplement's name as the AI wrote it. */
export const productsForSupplements = async (supplements: { name?: string }[], dietType = '') => {
  const vegan = /vegan/i.test(dietType);
  const out: Record<string, unknown[]> = {};
  const used = new Set<string>();
  for (const s of supplements.slice(0, 8)) {
    const name = String(s?.name || '').trim();
    if (!name || out[name]) continue;
    const terms = searchTermsFor(name);
    if (!terms.length) {
      out[name] = [];
      continue;
    }
    const match = terms.flatMap((t) => [
      { name: { contains: t, mode: 'insensitive' as const } },
      { tags: { has: t } },
      { category: { name: { contains: t, mode: 'insensitive' as const } } },
    ]);
    const products = await prisma.product.findMany({
      where: { isActive: true, stock: { gt: 0 }, OR: match },
      select: productSelect,
      orderBy: [{ isFeatured: 'desc' }, { avgRating: 'desc' }, { reviewCount: 'desc' }],
      take: 6,
    });
    out[name] = products
      .filter((p) => !(vegan && NOT_VEGAN.test(p.name)))
      // Don't show the same product under two supplements (e.g. "Whey" and "Protein").
      .filter((p) => !used.has(p.id))
      .slice(0, 2);
    out[name].forEach((p: any) => used.add(p.id));
  }
  return out;
};
