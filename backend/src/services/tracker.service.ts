import { z } from 'zod';
import prisma from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';

/** "2026-12-06" in India time. */
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const prevDay = (day: string) => istDay(new Date(new Date(`${day}T12:00:00+05:30`).getTime() - 86400_000));

/** Days in a row with an entry, ending today (or yesterday, so the streak isn't lost before logging today). */
const streak = (days: Set<string>, now = new Date()) => {
  let day = istDay(now);
  if (!days.has(day)) day = prevDay(day);
  let n = 0;
  while (days.has(day)) {
    n++;
    day = prevDay(day);
  }
  return n;
};

export const logStatsSchema = z.object({
  weight: z.coerce.number().min(20, 'Enter your weight in kg').max(400, 'Enter your weight in kg'),
  bodyFat: z.coerce.number().min(2).max(70).nullish(),
  muscleMass: z.coerce.number().min(5).max(200).nullish(),
  notes: z.string().trim().max(500).nullish(),
});

export const logSupplementSchema = z.object({
  name: z.string().trim().min(1, 'Enter the supplement name').max(80),
  dosage: z.string().trim().max(40).nullish(),
});

/**
 * The tracker's profile. It is created the first time someone logs, from their latest AI plan
 * (height, age, goal...) if they have one; otherwise with what we know (their weight).
 */
const ensureProfile = async (userId: string, weight?: number) => {
  const existing = await prisma.fitnessProfile.findUnique({ where: { userId } });
  if (existing) return existing;
  const plan = await prisma.fitnessPlan.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { input: true, goal: true } });
  const i = (plan?.input || {}) as Record<string, unknown>;
  const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  try {
    return await prisma.fitnessProfile.create({
      data: {
        userId,
        height: num(i.height_cm, 0),
        weight: weight ?? num(i.weight_kg, 0),
        age: Math.round(num(i.age, 0)),
        gender: String(i.gender || 'unspecified').slice(0, 20),
        goal: String(i.goal || plan?.goal || 'general').slice(0, 40),
        workoutDays: Math.round(num(i.workout_days_per_week, 0)),
        activityLevel: String(i.activity_level || 'unspecified').slice(0, 40),
        dietType: String(i.diet_type || 'unspecified').slice(0, 40),
      },
    });
  } catch {
    // Two first logs at once: the other request created it.
    return prisma.fitnessProfile.findUniqueOrThrow({ where: { userId } });
  }
};

export const trackerService = {
  /** Log today's weight (and body fat / notes). */
  logStats: async (userId: string, body: unknown) => {
    const parsed = logStatsSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || 'Check the numbers');
    const data = parsed.data;
    const profile = await ensureProfile(userId, data.weight);

    const log = await prisma.progressLog.create({
      data: {
        fitnessProfileId: profile.id,
        weight: data.weight,
        bodyFat: data.bodyFat ?? null,
        muscleMass: data.muscleMass ?? null,
        notes: data.notes || null,
      },
    });
    await prisma.fitnessProfile.update({ where: { id: profile.id }, data: { weight: data.weight, lastUpdated: new Date() } });
    return log;
  },

  /** Weight entries for the chart (30d, 90d or all). */
  getLogs: async (userId: string, period = '30d') => {
    const profile = await prisma.fitnessProfile.findUnique({ where: { userId }, select: { id: true } });
    if (!profile) return [];
    const days = period === '90d' ? 90 : period === 'all' ? null : 30;
    return prisma.progressLog.findMany({
      where: { fitnessProfileId: profile.id, ...(days && { loggedAt: { gte: new Date(Date.now() - days * 86400_000) } }) },
      select: { id: true, weight: true, bodyFat: true, notes: true, loggedAt: true },
      orderBy: { loggedAt: 'asc' },
      take: 1000,
    });
  },

  /** Log a supplement taken today. */
  logSupplement: async (userId: string, body: unknown) => {
    const parsed = logSupplementSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || 'Enter the supplement name');
    const profile = await ensureProfile(userId);
    return prisma.supplementIntake.create({
      data: { fitnessProfileId: profile.id, supplementName: parsed.data.name, dosage: parsed.data.dosage || null },
    });
  },

  /**
   * Real numbers for the tracker page: streaks, days logged, weight change, today's supplements,
   * and the targets from the customer's latest AI plan.
   */
  getStreaks: async (userId: string) => {
    const [profile, plan] = await Promise.all([
      prisma.fitnessProfile.findUnique({ where: { userId }, select: { id: true, goal: true } }),
      prisma.fitnessPlan.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, goal: true, metrics: true, plan: true, createdAt: true },
      }),
    ]);

    const m = (plan?.metrics || {}) as Record<string, any>;
    const p = (plan?.plan || {}) as Record<string, any>;
    const planSupplements: string[] = Array.isArray(p.supplements)
      ? p.supplements.map((s: any) => String(s?.name || s || '')).filter(Boolean).slice(0, 6)
      : [];
    const planInfo = plan
      ? {
          id: plan.id,
          goal: plan.goal,
          createdAt: plan.createdAt,
          caloriesTarget: m.calories_target ?? null,
          proteinG: m.protein_g ?? null,
          targetWeight: m.target_weight_kg ?? null,
          supplements: planSupplements,
        }
      : null;

    if (!profile) {
      return { hasData: false, logStreak: 0, suppStreak: 0, daysLogged: 0, firstLogAt: null, lastLogAt: null, weightChange: 0, today: [], plan: planInfo };
    }

    const since = new Date(Date.now() - 400 * 86400_000);
    const [logs, intakes, first] = await Promise.all([
      prisma.progressLog.findMany({ where: { fitnessProfileId: profile.id, loggedAt: { gte: since } }, select: { loggedAt: true, weight: true }, orderBy: { loggedAt: 'desc' }, take: 2000 }),
      prisma.supplementIntake.findMany({ where: { fitnessProfileId: profile.id, takenAt: { gte: since } }, select: { supplementName: true, dosage: true, takenAt: true }, orderBy: { takenAt: 'desc' }, take: 2000 }),
      prisma.progressLog.findFirst({ where: { fitnessProfileId: profile.id }, orderBy: { loggedAt: 'asc' }, select: { loggedAt: true, weight: true } }),
    ]);

    const logDays = new Set(logs.map((l) => istDay(l.loggedAt)));
    const suppDays = new Set(intakes.map((s) => istDay(s.takenAt)));
    const today = istDay(new Date());

    return {
      hasData: logs.length > 0 || intakes.length > 0,
      logStreak: streak(logDays),
      suppStreak: streak(suppDays),
      daysLogged: await prisma.progressLog
        .findMany({ where: { fitnessProfileId: profile.id }, select: { loggedAt: true }, take: 5000 })
        .then((all) => new Set(all.map((l) => istDay(l.loggedAt))).size),
      firstLogAt: first?.loggedAt ?? null,
      lastLogAt: logs[0]?.loggedAt ?? null,
      currentWeight: logs[0]?.weight ?? null,
      weightChange: first && logs[0] ? Math.round((logs[0].weight - first.weight) * 10) / 10 : 0,
      today: intakes.filter((s) => istDay(s.takenAt) === today).map((s) => ({ name: s.supplementName, dosage: s.dosage, takenAt: s.takenAt })),
      recentSupplements: [...new Set(intakes.map((s) => s.supplementName))].slice(0, 8),
      plan: planInfo,
    };
  },
};
