'use client';
import { useState } from 'react';
import { Icon, type IconName } from '../icons';

interface Role { key: string; label: string; icon: IconName; line: string; sees: Array<[IconName, string, string]>; cannot: string }
const ROLES: Role[] = [
  { key: 'employee', label: 'An employee', icon: 'user', line: 'One simple home screen for your own working life.',
    sees: [['clock', 'Check in and out', 'One button when you start and finish your day.'], ['calendar', 'Ask for leave', 'See how many days you have left and follow your request.'], ['receipt', 'Your payslips', 'Download each month\'s payslip as a PDF once payroll is done.'], ['edit', 'Your own profile', 'Add your education, past jobs and emergency contacts, and ask HR to correct the rest.']],
    cannot: 'You only ever see your own record, never a colleague\'s.' },
  { key: 'manager', label: 'A manager', icon: 'users', line: 'Your team\'s requests come to you, and only your team\'s.',
    sees: [['inbox', 'Requests to decide', 'Approve or decline leave and attendance corrections from your people.'], ['clock', 'Who is in today', 'Attendance for your team or your branch at a glance.'], ['chart', 'Team reports', 'Attendance and leave numbers you can download as a spreadsheet file.'], ['bell', 'Notifications', 'A message in the app when something needs you.']],
    cannot: 'Salaries and bank details stay hidden from you.' },
  { key: 'hr', label: 'HR', icon: 'clipboard', line: 'Every person\'s record in one place, from the day they join to the day they leave.',
    sees: [['users', 'Employee records', 'Personal details, documents, branch, department, manager and history.'], ['clipboard', 'Joining and leaving checklists', 'A list of tasks with due dates so nothing is forgotten.'], ['sliders', 'Leave and attendance rules', 'Leave types, yearly allowances, shifts, holidays and late-coming rules.'], ['upload', 'Bring your people in', 'Upload a spreadsheet file of employees instead of typing them one by one.']],
    cannot: 'HR does not see bank accounts or run payroll: that belongs to finance.' },
  { key: 'finance', label: 'Finance', icon: 'rupee', line: 'A monthly pay run that one person prepares and a different person approves.',
    sees: [['layers', 'Salary structures', 'Build a salary from parts such as basic pay, allowances and deductions.'], ['rupee', 'The monthly pay run', 'Attendance and leave feed the calculation; you check it line by line.'], ['shield', 'A second pair of eyes', 'The person who prepares a pay run cannot be the one who approves it.'], ['receipt', 'Payslips', 'When the run is final, every employee gets a payslip to download.']],
    cannot: 'Convoy works out pay and payslips. It does not move money from your bank.' },
  { key: 'recruiter', label: 'A recruiter', icon: 'briefcase', line: 'A desk for hiring: who to call today, who is interviewing, who joined.',
    sees: [['phone', 'Daily calling sheet', 'Work through candidates and record how each call went.'], ['target', 'Targets and closures', 'See your monthly target, what is closed and what is still pending.'], ['calendar', 'Interviews', 'Schedule rounds and keep every candidate\'s next step in view.'], ['check', 'From candidate to employee', 'A selected candidate becomes an employee record without retyping.']],
    cannot: 'Recruiters do not see employee salaries or records.' },
  { key: 'owner', label: 'The owner', icon: 'building', line: 'You set the company up and decide who is allowed to do what.',
    sees: [['building', 'Branches and departments', 'Describe your company the way it really is, with its own holidays.'], ['shield', 'Roles and access', 'Nine ready-made roles, or build your own. Limit people to their branch.'], ['history', 'A record of every change', 'Who changed what, and when, across the whole company.'], ['card', 'Plan and usage', 'How many people and branches you use against your plan.']],
    cannot: 'Even the owner needs to grant themselves payroll access on purpose. Nothing is open by default.' },
];

/** "Who are you?" Pick a role and see what Convoy shows that person, and what it keeps from them. */
export function RoleSwitch() {
  const [on, setOn] = useState(0);
  const r = ROLES[on]!;
  const key = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault(); const n = (i + d + ROLES.length) % ROLES.length; setOn(n);
    (e.currentTarget.parentElement?.children[n] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="rs">
      <div className="rs-tabs" role="tablist" aria-label="Choose who you are">
        {ROLES.map((x, i) => (
          <button key={x.key} type="button" role="tab" id={`rs-tab-${x.key}`} aria-selected={i === on} aria-controls="rs-panel" tabIndex={i === on ? 0 : -1} className={i === on ? 'on' : ''} onClick={() => setOn(i)} onKeyDown={(e) => key(e, i)}>
            <Icon name={x.icon} size={18} />{x.label}
          </button>
        ))}
      </div>
      <div className="rs-panel" role="tabpanel" id="rs-panel" aria-labelledby={`rs-tab-${r.key}`} key={r.key}>
        <p className="rs-line">{r.line}</p>
        <ul className="rs-grid">
          {r.sees.map(([icon, t, d]) => <li key={t}><span className="stat-ico"><Icon name={icon} size={20} /></span><div><strong>{t}</strong><span>{d}</span></div></li>)}
        </ul>
        <p className="rs-cannot"><Icon name="lock" size={16} />{r.cannot}</p>
      </div>
    </div>
  );
}
