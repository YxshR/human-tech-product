'use client';
import { useEffect, useState } from 'react';
import { Icon, type IconName } from '../icons';

/* Five small working toys, one per stop on the route. Nothing here talks to a server: the names and numbers are made up. */

const time = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

function JoinDemo() {
  const TASKS = ['Collect ID proof and education certificates', 'Add bank account for salary', 'Hand over laptop and SIM card', 'Add an emergency contact'];
  const [done, setDone] = useState<boolean[]>([true, false, false, false]);
  const n = done.filter(Boolean).length;
  return (
    <div className="jd">
      <div className="jd-head"><span className="avatar">AR</span><div><strong>Asha Rao joins on Monday</strong><span className="muted">Joining checklist · {n} of {TASKS.length} done</span></div></div>
      <div className="progress ok" role="progressbar" aria-valuemin={0} aria-valuemax={TASKS.length} aria-valuenow={n} aria-label="Checklist progress"><span style={{ width: `${(n / TASKS.length) * 100}%` }} /></div>
      <ul className="jd-list">
        {TASKS.map((t, i) => <li key={t}><label className={done[i] ? 'done' : ''}><input type="checkbox" checked={!!done[i]} onChange={() => setDone((d) => d.map((v, j) => (j === i ? !v : v)))} /><span>{t}</span></label></li>)}
      </ul>
      <p className="jd-note" role="status">{n === TASKS.length ? 'Everything is ready. Asha has a profile, a sign-in and her equipment on record.' : 'Tick the tasks off. HR sees at a glance what is still open before her first day.'}</p>
    </div>
  );
}

function AttendanceDemo() {
  const [inAt, setIn] = useState<Date | null>(null); const [outAt, setOut] = useState<Date | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(t); }, []);
  const state = !inAt ? 'Not checked in yet' : !outAt ? 'Present · at work' : 'Day complete';
  return (
    <div className="jd">
      <div className="jd-clock"><span className="muted">Right now</span><strong suppressHydrationWarning>{now ? time(now) : '—'}</strong></div>
      <div className="jd-row">
        {!inAt ? <button type="button" className="btn primary lg" onClick={() => setIn(new Date())}><Icon name="clock" size={18} />Check in</button>
          : !outAt ? <button type="button" className="btn primary lg" onClick={() => setOut(new Date())}><Icon name="check" size={18} />Check out</button>
            : <button type="button" className="btn lg" onClick={() => { setIn(null); setOut(null); }}>Start the day again</button>}
        <span className={`pill ${inAt ? 'ok' : ''}`} role="status">{state}</span>
      </div>
      <dl className="jd-kv"><div><dt>Checked in</dt><dd>{inAt ? time(inAt) : '—'}</dd></div><div><dt>Checked out</dt><dd>{outAt ? time(outAt) : '—'}</dd></div><div><dt>Goes to</dt><dd>Your manager and payroll</dd></div></dl>
      <p className="jd-note">One press. Forgot to check in? Ask for a correction and your manager approves it.</p>
    </div>
  );
}

function LeaveDemo() {
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const balance = step === 2 ? 10 : 12;
  return (
    <div className="jd">
      <div className="jd-bal"><div><span className="muted">Casual leave left</span><strong>{balance} days</strong></div><div><span className="muted">Waiting for a decision</span><strong>{step === 1 ? '2 days' : '0 days'}</strong></div></div>
      <div className="jd-req">
        <div><strong>Thu 14 – Fri 15 · Family function</strong><span className="muted">Vikram Singh · 2 days of casual leave</span></div>
        <span className={`pill ${step === 2 ? 'ok' : step === 1 ? 'warn' : ''}`} role="status">{step === 0 ? 'Not sent' : step === 1 ? 'Waiting for manager' : 'Approved'}</span>
      </div>
      <div className="jd-row">
        {step === 0 && <button type="button" className="btn primary" onClick={() => setStep(1)}>Ask for these 2 days</button>}
        {step === 1 && <><button type="button" className="btn primary" onClick={() => setStep(2)}>Approve as the manager</button><button type="button" className="btn" onClick={() => setStep(0)}>Cancel request</button></>}
        {step === 2 && <button type="button" className="btn" onClick={() => setStep(0)}>Try again</button>}
      </div>
      <p className="jd-note">{step === 2 ? 'The days come off the balance and show as leave on the attendance calendar, so payroll already knows.' : 'The employee asks, the right manager decides, and the balance updates itself.'}</p>
    </div>
  );
}

function PayrollDemo() {
  const STEPS: Array<[string, string, string]> = [
    ['Prepare', 'Meera · Finance', 'Meera starts the pay run for November. Attendance and approved leave are pulled in.'],
    ['Calculate', 'Meera · Finance', 'Every salary is worked out from its parts. Anything odd is listed for Meera to resolve first.'],
    ['Approve', 'Rohan · Approver', 'Rohan checks the totals. Meera cannot approve her own work: the button is not there for her.'],
    ['Payslips', 'Everyone', 'The run is locked. Each employee can now download their payslip as a PDF.'],
  ];
  const [at, setAt] = useState(0);
  return (
    <div className="jd">
      <ol className="jd-steps" aria-label="Pay run steps">
        {STEPS.map(([t], i) => <li key={t} className={i < at ? 'done' : i === at ? 'on' : ''} aria-current={i === at ? 'step' : undefined}><span className="n">{i < at ? <Icon name="check" size={14} /> : i + 1}</span>{t}</li>)}
      </ol>
      <div className="jd-pay" role="status">
        <span className="pill info">{STEPS[at]![1]}</span>
        <p>{STEPS[at]![2]}</p>
        <dl className="jd-kv"><div><dt>People in this run</dt><dd>48</dd></div><div><dt>Prepared by</dt><dd>Meera</dd></div><div><dt>Approved by</dt><dd>{at >= 3 ? 'Rohan' : 'Not yet'}</dd></div></dl>
      </div>
      <div className="jd-row">
        {at < 3 ? <button type="button" className="btn primary" onClick={() => setAt(at + 1)}>{at === 2 ? 'Approve as Rohan' : at === 1 ? 'Send to Rohan for approval' : 'Calculate salaries'}</button>
          : <button type="button" className="btn" onClick={() => setAt(0)}>Run it again</button>}
      </div>
    </div>
  );
}

function HiringDemo() {
  const STAGES = ['New', 'Contacted', 'Interview', 'Selected', 'Joined'];
  const [at, setAt] = useState(1);
  return (
    <div className="jd">
      <div className="jd-pipe">
        {STAGES.map((s, i) => (
          <div key={s} className={`jd-col ${i === at ? 'on' : ''}`}><span className="jd-col-h">{s}</span>
            {i === at && <div className="jd-card"><strong>Rahul Sharma</strong><span className="muted">Java developer · Pune</span></div>}
            {i === 0 && at !== 0 && <div className="jd-card ghost"><strong>Divya Menon</strong><span className="muted">Not called yet</span></div>}
          </div>
        ))}
      </div>
      <div className="jd-row">
        {at < STAGES.length - 1 ? <button type="button" className="btn primary" onClick={() => setAt(at + 1)}>Move Rahul to “{STAGES[at + 1]}”<Icon name="arrowRight" size={16} /></button>
          : <button type="button" className="btn" onClick={() => setAt(1)}>Start again</button>}
      </div>
      <p className="jd-note" role="status">{at === STAGES.length - 1 ? 'Rahul joined. His details carry over into an employee record, and his joining checklist can begin.' : at === 3 ? 'Selected. One more step and the candidate becomes an employee, without typing anything twice.' : 'Recruiters log each call, book interviews and always see who needs a follow-up today.'}</p>
    </div>
  );
}

const STOPS: Array<{ key: string; icon: IconName; label: string; title: string; text: string; Demo: () => React.ReactElement }> = [
  { key: 'join', icon: 'clipboard', label: 'Someone joins', title: 'A new person joins', text: 'HR opens a joining checklist. Documents, bank details and equipment are collected once and kept on the person\'s record.', Demo: JoinDemo },
  { key: 'attend', icon: 'clock', label: 'They come to work', title: 'They come to work', text: 'Each day starts with a check-in. Managers see who is in, and the month\'s attendance is ready when payroll needs it.', Demo: AttendanceDemo },
  { key: 'leave', icon: 'calendar', label: 'They take a day off', title: 'They take a day off', text: 'Leave is asked for and approved in the app. Balances keep themselves up to date, so nobody keeps a tally in a spreadsheet.', Demo: LeaveDemo },
  { key: 'pay', icon: 'rupee', label: 'Everyone is paid', title: 'Everyone gets paid correctly', text: 'Once a month, finance prepares the pay run and a second person approves it. Then payslips appear for every employee.', Demo: PayrollDemo },
  { key: 'hire', icon: 'briefcase', label: 'You hire again', title: 'The company grows', text: 'Recruiters track every candidate from first call to joining day. The person who joins becomes your next employee record.', Demo: HiringDemo },
];

/** The route through a working month. Pick a stop (or walk through with Next) and try what happens there. */
export function Journey() {
  const [on, setOn] = useState(0);
  const s = STOPS[on]!;
  const key = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault(); const n = (i + d + STOPS.length) % STOPS.length; setOn(n);
    (e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[n])?.focus();
  };
  return (
    <div className="jr">
      <div className="jr-route" role="tablist" aria-label="Stops on the route" aria-orientation="vertical" style={{ '--at': on } as React.CSSProperties}>
        <span className="jr-line" aria-hidden="true"><i /></span>
        {STOPS.map((x, i) => (
          <button key={x.key} type="button" role="tab" id={`jr-tab-${x.key}`} aria-selected={i === on} aria-controls="jr-panel" tabIndex={i === on ? 0 : -1} className={i === on ? 'on' : i < on ? 'past' : ''} onClick={() => setOn(i)} onKeyDown={(e) => key(e, i)}>
            <span className="jr-dot"><Icon name={x.icon} size={18} /></span><span className="jr-label"><small>Stop {i + 1}</small>{x.label}</span>
          </button>
        ))}
      </div>
      <div className="jr-panel" role="tabpanel" id="jr-panel" aria-labelledby={`jr-tab-${s.key}`}>
        <div className="jr-copy" key={s.key}>
          <span className="site-pill">Stop {on + 1} of {STOPS.length}</span>
          <h3>{s.title}</h3><p>{s.text}</p>
        </div>
        <div className="jr-demo" key={`${s.key}-demo`}><span className="jr-try">Try it</span><s.Demo /></div>
        <div className="jr-nav">
          <button type="button" className="btn" onClick={() => setOn((on - 1 + STOPS.length) % STOPS.length)} disabled={on === 0}>Back</button>
          <button type="button" className="btn primary" onClick={() => setOn((on + 1) % STOPS.length)}>{on === STOPS.length - 1 ? 'Back to the start' : `Next: ${STOPS[on + 1]!.label}`}<Icon name="arrowRight" size={16} /></button>
        </div>
      </div>
    </div>
  );
}
