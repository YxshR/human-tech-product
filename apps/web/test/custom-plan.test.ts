import { describe, expect, it } from 'vitest';
import { CUSTOM_PLAN as API_PLAN, customPlanQuote as apiQuote } from '@convoy/contracts';
import { CUSTOM_FROM, CUSTOM_PLAN, clampSize, customPlanQuote } from '../src/lib/custom-plan';

describe('Customize plan sliders', () => {
  it('use exactly the rates the API prices from', () => {
    expect(JSON.parse(JSON.stringify(CUSTOM_PLAN))).toEqual(JSON.parse(JSON.stringify(API_PLAN)));
    for (const e of [10, 50, 100, 110, 250, 500, 510, 1990, 2000, 2010, 5000]) for (const b of [1, 2, 15, 200]) expect(customPlanQuote(e, b)).toEqual(apiQuote(e, b));
  });
  it('price a few sizes as published', () => {
    expect(customPlanQuote(10, 1).total).toBe(3599); expect(CUSTOM_FROM).toBe(3599);
    expect(customPlanQuote(100, 2).total).toBe(9499);
    expect(customPlanQuote(250, 15).total).toBe(22749);
    expect(customPlanQuote(5000, 200).total).toBe(2999 + 6000 + 18000 + 52500 + 75000 + 99500);
  });
  it('never gets cheaper as a company grows', () => {
    let last = 0;
    for (let e = 10; e <= 5000; e += 10) { const t = customPlanQuote(e, 1).total; expect(t).toBeGreaterThan(last); last = t; }
  });
  it('clamps whatever arrives in a link to an allowed size', () => {
    expect(clampSize('employees', '123')).toBe(120); expect(clampSize('employees', '999999')).toBe(5000); expect(clampSize('employees', '-4')).toBe(10);
    expect(clampSize('employees', 'abc')).toBe(100); expect(clampSize('employees', undefined)).toBe(100);
    expect(clampSize('branches', '0')).toBe(1); expect(clampSize('branches', '7.4')).toBe(7); expect(clampSize('branches', '900')).toBe(200);
  });
});
