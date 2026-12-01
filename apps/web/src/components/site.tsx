import Link from 'next/link';
import { LogoMark } from './logo';
import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { Icon } from './icons';
import { SiteMenu } from './home/site-menu';

const NAV: Array<[string, string]> = [['/#tour', 'Tour'], ['/#roles', 'Who it is for'], ['/#features', 'Features'], ['/pricing', 'Pricing'], ['/#faq', 'FAQ']];

/** Header for the public pages. Shows "Open app" instead of Sign in when a session already exists. */
export async function SiteHeader() {
  const signedIn = !!(await cookies()).get('ht_session');
  return (
    <header className="site-head">
      <div className="site-wrap site-head-in">
        <Link href="/" className="site-brand"><span className="logo" aria-hidden="true"><LogoMark size={20} /></span><span className="brand">Con<span>voy</span></span></Link>
        <nav className="site-nav" aria-label="Main">
          {NAV.map(([href, label]) => <Link key={href} href={href}>{label}</Link>)}
        </nav>
        <div className="site-cta">
          {signedIn ? <Link className="btn primary" href="/dashboard">Open app <Icon name="arrowRight" size={16} /></Link> : <>
            <Link className="btn ghost" href="/login">Sign in</Link>
            <Link className="btn primary" href="/signup">Get started</Link>
          </>}
          {/* Phones and tablets: the links above are hidden, so offer them in a menu. Plain <details>, works without JavaScript. */}
          <SiteMenu links={signedIn ? NAV : [...NAV, ['/login', 'Sign in']]} />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <div className="site-wrap site-foot-in">
        <div><div className="site-brand"><span className="logo" aria-hidden="true"><LogoMark size={20} /></span><span className="brand">Con<span>voy</span></span></div>
          <p className="muted" style={{ maxWidth: 320 }}>Your whole company, moving together: people records, attendance, leave, payroll and hiring for Indian companies.</p></div>
        <div><strong>Product</strong><Link href="/#tour">Tour</Link><Link href="/#features">Features</Link><Link href="/pricing">Pricing</Link><Link href="/#faq">FAQ</Link></div>
        <div><strong>Account</strong><Link href="/login">Sign in</Link><Link href="/signup">Get started</Link></div>
      </div>
      <div className="site-wrap muted site-legal">© {new Date().getFullYear()} Convoy. All rights reserved.</div>
    </footer>
  );
}

export const Section = ({ id, title, lead, children, tone }: { id?: string; title?: string; lead?: ReactNode; children: ReactNode; tone?: 'alt' }) => (
  <section id={id} className={`site-sec ${tone ?? ''}`}><div className="site-wrap">{title && <div className="site-sec-head"><h2>{title}</h2>{lead && <p className="muted">{lead}</p>}</div>}{children}</div></section>
);

import { PLANS } from '@/lib/plans';
import { PlanBuilder } from './plan-builder';

/** The "size your own plan" section the Customize card jumps to. Lives on every page that shows the plan cards. */
export function PlanBuilderSection({ employees, branches }: { employees?: number; branches?: number }) {
  return (
    <Section id="build" title="Customize: set your own size" lead="Move the two meters to match your company. You pay for the size you choose, and you see exactly how the price is made up.">
      <PlanBuilder mode="link" employees={employees} branches={branches} />
    </Section>
  );
}
export function PlanCards() {
  return (
    <div className="plan-grid">
      {PLANS.map((p) => (
        <article key={p.code} className={`plan ${p.highlight ? 'hot' : ''}`}>
          {p.highlight && <span className="plan-flag">Most popular</span>}
          <h3>{p.name}</h3><p className="muted">{p.tagline}</p>
          <div className="plan-price"><strong>{p.price}</strong><span> {p.per}</span></div>
          <ul className="plan-list"><li><Icon name="users" size={16} />{p.people}</li><li><Icon name="building" size={16} />{p.branches}</li></ul>
          <ul className="plan-feat">{p.features.map((f) => <li key={f}><Icon name="check" size={16} />{f}</li>)}</ul>
          {p.code === 'customize'
            ? <a className="btn block" href="#build">{p.cta}</a>
            : <Link className={`btn block ${p.highlight ? 'primary' : ''}`} href={`/signup?plan=${p.code}`}>{p.cta}</Link>}
          <span className="hint" style={{ textAlign: 'center' }}>{p.code === 'free' ? 'Free for good. No card needed.' : p.code === 'customize' ? 'You choose the size next. 14-day trial.' : '14-day trial. No card needed.'}</span>
        </article>
      ))}
    </div>
  );
}

export const FAQ_ITEMS: Array<[string, string]> = [
  ['How do I get started?', 'Sign in with Google, choose a plan and name your company. Your company is created straight away and you can start adding people.'],
  ['Do I have to pay to start?', 'No. The Free plan is free for small teams, and Pro and Customize begin with a 14-day trial. No card is needed to sign up.'],
  ['How does the Customize price work?', 'You choose how many employees and branches you need with two meters and the monthly price follows: a platform fee that includes your first branch, a rate per employee that gets lower as you grow, and a flat amount for each extra branch. You see the full breakdown before you sign up.'],
  ['Can I change plans later?', 'Yes. Ask us and we move you up or down; your data stays exactly where it is.'],
  ['Is it built for Indian payroll?', 'Amounts are in rupees, dates and cut-offs follow India time, and statutory rules (PF, ESI, professional tax, TDS and so on) are set up as data and approved by a second person before they are used. We do not ship hidden defaults.'],
  ['How is our data protected?', 'Every company is isolated at the database level. Sensitive identifiers are encrypted, every change is recorded in an audit log, and payroll needs a second person to approve.'],
  ['Who can see what?', 'Roles and branch scope decide it. An employee sees their own record and payslips; managers see their team; HR and finance see what their role allows.'],
  ['Does Convoy pay salaries from our bank?', 'No. Convoy works out each salary, has a second person approve the pay run and produces a payslip for every employee. Sending the money stays with you and your bank.'],
  ['Can employees use it on their phones?', 'Yes. Convoy is a website that works on phones, tablets and computers, with light and dark themes. There is nothing to install.'],
];
export function Faq() {
  return <div className="faq">{FAQ_ITEMS.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>;
}
