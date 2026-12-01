/**
 * The Customize plan's rates, for the sliders in the browser. This is a copy of CUSTOM_PLAN / customPlanQuote in
 * @convoy/contracts (which the API prices from) kept here so client components do not pull the whole contracts package
 * into the browser. test/custom-plan.test.ts fails if the two ever differ. PLACEHOLDER RATES: confirm before launch.
 */
export const CUSTOM_PLAN = {
  employees: { min: 10, max: 5000, step: 10, default: 100 },
  branches: { min: 1, max: 200, step: 1, default: 2 },
  base: 2999,
  perExtraBranch: 500,
  tiers: [{ upTo: 100, rate: 60 }, { upTo: 500, rate: 45 }, { upTo: 2000, rate: 35 }, { upTo: 5000, rate: 25 }],
} as const;

export interface CustomPlanQuote { employees: number; branches: number; base: number; employeesCost: number; branchesCost: number; total: number; lines: Array<{ count: number; rate: number; cost: number }> }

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

/** Bring anything (a query-string value, a typed number) to a size the plan allows. */
export function clampSize(kind: 'employees' | 'branches', raw: unknown): number {
  const r = CUSTOM_PLAN[kind];
  const n = Math.round(Number(raw) / r.step) * r.step;
  return Number.isFinite(n) ? Math.min(r.max, Math.max(r.min, n)) : r.default;
}
export const rupees = (n: number): string => `₹${n.toLocaleString('en-IN')}`;
/** The lowest possible Customize price, for "from ₹…" labels. */
export const CUSTOM_FROM = customPlanQuote(CUSTOM_PLAN.employees.min, CUSTOM_PLAN.branches.min).total;
