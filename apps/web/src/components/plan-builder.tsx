'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { CUSTOM_PLAN, clampSize, customPlanQuote, rupees } from '@/lib/custom-plan';

type Kind = 'employees' | 'branches';
const LABEL: Record<Kind, { title: string; hint: string; unit: [string, string] }> = {
  employees: { title: 'How many employees?', hint: 'Everyone on your payroll or attendance. You can raise this later.', unit: ['employee', 'employees'] },
  branches: { title: 'How many branches?', hint: 'Offices, stores, sites or plants. The first one is included.', unit: ['branch', 'branches'] },
};

/**
 * The slider's stops. Employees run from 10 to 5,000, so an even scale would squeeze every small company into the first
 * few pixels: instead the stops are close together at the small end and wider apart at the large end. The number box
 * beside the slider still takes any size the plan allows.
 */
const STOPS: Record<Kind, number[]> = {
  employees: [...Array.from({ length: 20 }, (_, i) => 10 + i * 10), ...Array.from({ length: 16 }, (_, i) => 250 + i * 50), ...Array.from({ length: 16 }, (_, i) => 1250 + i * 250)],
  branches: [...Array.from({ length: 20 }, (_, i) => 1 + i), ...Array.from({ length: 16 }, (_, i) => 25 + i * 5), ...Array.from({ length: 10 }, (_, i) => 110 + i * 10)],
};
const nearestStop = (kind: Kind, value: number): number => STOPS[kind].reduce((best, v, i, all) => (Math.abs(v - value) < Math.abs(all[best]! - value) ? i : best), 0);

/** A number that glides to its new value instead of jumping, unless the visitor asked for less motion. */
function useGlide(target: number): number {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { from.current = target; setShown(target); return; }
    const start = from.current; const t0 = performance.now(); let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / 320); const eased = 1 - (1 - k) ** 3;
      const v = Math.round(start + (target - start) * eased);
      from.current = v; setShown(v);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return shown;
}

function SizeMeter({ kind, value, onChange }: { kind: Kind; value: number; onChange: (n: number) => void }) {
  const r = CUSTOM_PLAN[kind]; const l = LABEL[kind]; const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const stops = STOPS[kind]; const at = nearestStop(kind, value);
  const pct = (at / (stops.length - 1)) * 100;
  return (
    <div className="pb-meter">
      <div className="pb-meter-top">
        <label htmlFor={`${id}-range`}><strong>{l.title}</strong><span className="hint">{l.hint}</span></label>
        <div className="pb-num">
          <button type="button" className="btn sm" aria-label={`Fewer ${l.unit[1]}`} onClick={() => onChange(clampSize(kind, value - r.step))} disabled={value <= r.min}>−</button>
          <input type="number" inputMode="numeric" aria-label={`Number of ${l.unit[1]}`} min={r.min} max={r.max} step={r.step} value={typed ?? value}
            onChange={(e) => { setTyped(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && n >= r.min && n <= r.max) onChange(clampSize(kind, n)); }}
            onBlur={() => { if (typed !== null) { onChange(clampSize(kind, typed === '' ? value : typed)); setTyped(null); } }} />
          <button type="button" className="btn sm" aria-label={`More ${l.unit[1]}`} onClick={() => onChange(clampSize(kind, value + r.step))} disabled={value >= r.max}>+</button>
        </div>
      </div>
      <input id={`${id}-range`} className="pb-range" type="range" min={0} max={stops.length - 1} step={1} value={at} style={{ '--p': `${pct}%` } as React.CSSProperties}
        aria-valuetext={`${value.toLocaleString('en-IN')} ${l.unit[value === 1 ? 0 : 1]}`} onChange={(e) => { setTyped(null); onChange(clampSize(kind, stops[Number(e.target.value)] ?? value)); }} />
      <div className="pb-scale" aria-hidden="true"><span>{r.min.toLocaleString('en-IN')}</span><span>{r.max.toLocaleString('en-IN')}</span></div>
    </div>
  );
}

/**
 * The Customize plan's meters: pick employees and branches, see the monthly price follow.
 * `mode="link"` (public pages) ends in a button that carries the size into sign-up;
 * `mode="form"` (the set-up form) writes the size into hidden fields instead.
 */
export function PlanBuilder({ employees: e0, branches: b0, mode }: { employees?: number; branches?: number; mode: 'link' | 'form' }) {
  const [employees, setEmployees] = useState(clampSize('employees', e0)); const [branches, setBranches] = useState(clampSize('branches', b0));
  const q = customPlanQuote(employees, branches);
  const total = useGlide(q.total);
  const perHead = Math.round(q.total / employees);
  return (
    <div className="pb">
      <div className="pb-inputs">
        <SizeMeter kind="employees" value={employees} onChange={setEmployees} />
        <SizeMeter kind="branches" value={branches} onChange={setBranches} />
        <p className="hint pb-note">Larger than {CUSTOM_PLAN.employees.max.toLocaleString('en-IN')} employees or {CUSTOM_PLAN.branches.max} branches? Start with the largest size and tell us after you sign in.</p>
      </div>
      <div className="pb-quote">
        <span className="pb-quote-label">Your monthly price</span>
        <div className="pb-total" aria-hidden="true"><strong>{rupees(total)}</strong><span> a month</span></div>
        <p className="sr" role="status" aria-live="polite">{rupees(q.total)} a month for {employees.toLocaleString('en-IN')} employees and {branches} {branches === 1 ? 'branch' : 'branches'}.</p>
        <p className="pb-per">About {rupees(perHead)} per employee</p>
        <dl className="pb-lines">
          <div><dt>Platform, with your first branch</dt><dd>{rupees(q.base)}</dd></div>
          {q.lines.map((l) => <div key={l.rate}><dt>{l.count.toLocaleString('en-IN')} {l.count === 1 ? 'employee' : 'employees'} × {rupees(l.rate)}</dt><dd>{rupees(l.cost)}</dd></div>)}
          {branches > 1 && <div><dt>{branches - 1} more {branches - 1 === 1 ? 'branch' : 'branches'} × {rupees(CUSTOM_PLAN.perExtraBranch)}</dt><dd>{rupees(q.branchesCost)}</dd></div>}
          <div className="sum"><dt>Total each month</dt><dd>{rupees(q.total)}</dd></div>
        </dl>
        {mode === 'link'
          ? <a className="btn primary lg block" href={`/signup?plan=customize&employees=${employees}&branches=${branches}`}>Start with this plan</a>
          : <><input type="hidden" name="employees" value={employees} /><input type="hidden" name="branches" value={branches} /></>}
        <p className="hint" style={{ textAlign: 'center', margin: 0 }}>14-day trial. No card needed. The price drops per employee as you grow.</p>
      </div>
    </div>
  );
}
