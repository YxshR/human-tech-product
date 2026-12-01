'use client';
import { useState } from 'react';
import { Icon } from './icons';
import { PlanBuilder } from './plan-builder';
import { PLANS, type PlanCode } from '@/lib/plans';

/** The plan radios on the set-up form. Choosing Customize opens the meters for employees and branches. */
export function PlanPick({ chosen, employees, branches }: { chosen: PlanCode; employees?: number; branches?: number }) {
  const [code, setCode] = useState<PlanCode>(chosen);
  return (
    <>
      <div className="plan-pick">
        {PLANS.map((p) => (
          <label key={p.code}>
            <input type="radio" name="planCode" value={p.code} checked={p.code === code} onChange={() => setCode(p.code)} required aria-label={p.name} />
            <h3>{p.name}</h3>
            <div className="plan-price"><strong>{p.price}</strong><span> {p.per}</span></div>
            <span className="muted">{p.people} · {p.branches.toLowerCase()}</span>
            <ul>{p.features.slice(0, 4).map((f) => <li key={f}><Icon name="check" size={14} />{f}</li>)}</ul>
          </label>
        ))}
      </div>
      {code === 'customize' && (
        <div className="pb-wrap" aria-label="Size your Customize plan">
          <h3 style={{ margin: '0 0 4px' }}>Size your plan</h3>
          <p className="muted" style={{ margin: '0 0 14px' }}>Move the meters to match your company. The monthly price follows.</p>
          <PlanBuilder mode="form" employees={employees} branches={branches} />
        </div>
      )}
    </>
  );
}
