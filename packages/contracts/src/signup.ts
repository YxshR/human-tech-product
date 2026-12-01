import { z } from 'zod';

/** The three public plans: Free (small teams), Pro (paid) and Customize (sized by the company itself). */
export const PLAN_CODES = ['free', 'pro', 'customize'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

/**
 * Customize is metered: the company picks how many employees and branches it needs and the monthly price follows.
 * THE RATES BELOW ARE PLACEHOLDERS to confirm before launch. Whole rupees only, so the arithmetic is exact.
 * The web app keeps a copy for its sliders (apps/web/src/lib/custom-plan.ts); a web test fails if the two ever differ.
 */
export const CUSTOM_PLAN = {
  employees: { min: 10, max: 5000, step: 10, default: 100 },
  branches: { min: 1, max: 200, step: 1, default: 2 },
  /** Platform fee, which includes the first branch. */
  base: 2999,
  /** Each branch after the first. */
  perExtraBranch: 500,
  /** Per employee per month, cheaper as the company grows: the first 100, the next 400, the next 1,500, then the rest. */
  tiers: [{ upTo: 100, rate: 60 }, { upTo: 500, rate: 45 }, { upTo: 2000, rate: 35 }, { upTo: 5000, rate: 25 }],
} as const;

export interface CustomPlanQuote {
  employees: number; branches: number;
  base: number; employeesCost: number; branchesCost: number; total: number;
  /** How the employee cost is made up, one line per tier in use. */
  lines: Array<{ count: number; rate: number; cost: number }>;
}
/** The monthly price in whole rupees for a Customize plan of this size. Out-of-range sizes are a programming error here: validate first. */
export function customPlanQuote(employees: number, branches: number): CustomPlanQuote {
  const lines: CustomPlanQuote['lines'] = [];
  let from = 0;
  for (const t of CUSTOM_PLAN.tiers) {
    const count = Math.max(0, Math.min(employees, t.upTo) - from);
    if (count > 0) lines.push({ count, rate: t.rate, cost: count * t.rate });
    from = t.upTo;
  }
  const employeesCost = lines.reduce((n, l) => n + l.cost, 0);
  const branchesCost = Math.max(0, branches - 1) * CUSTOM_PLAN.perExtraBranch;
  return { employees, branches, base: CUSTOM_PLAN.base, employeesCost, branchesCost, total: CUSTOM_PLAN.base + employeesCost + branchesCost, lines };
}

const E = CUSTOM_PLAN.employees; const B = CUSTOM_PLAN.branches;
/** A signed-in person creates their own company on a plan. No payment or approval step. Sizes belong to Customize only. */
export const createMyCompany = z.object({
  planCode: z.enum(PLAN_CODES),
  companyName: z.string().trim().min(2).max(200),
  employees: z.number().int().min(E.min).max(E.max).multipleOf(E.step).optional(),
  branches: z.number().int().min(B.min).max(B.max).optional(),
}).strict().refine((v) => v.planCode === 'customize' || (v.employees === undefined && v.branches === undefined), { path: ['employees'], message: 'only the Customize plan is sized' });
export type CreateMyCompany = z.infer<typeof createMyCompany>;
