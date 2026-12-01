import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Icon, type IconName } from '@/components/icons';
import { Faq, PlanBuilderSection, PlanCards, Section } from '@/components/site';
import { ConvoyScene } from '@/components/home/convoy-scene';
import { Journey } from '@/components/home/journey';
import { RevealOnScroll } from '@/components/home/reveal';
import { RoleSwitch } from '@/components/home/role-switch';

export const dynamic = 'force-dynamic';
export const metadata = { title: { absolute: 'Convoy — your whole company, moving together' }, description: 'One place to look after the people in your company: records, attendance, leave, payroll and hiring. Built for Indian companies.' };

const GATES: Array<[IconName, string]> = [['clipboard', 'Joining'], ['clock', 'Attendance'], ['calendar', 'Leave'], ['rupee', 'Payroll'], ['briefcase', 'Hiring']];
const REPLACES = ['Attendance registers', 'Leave requests on WhatsApp', 'Salary spreadsheets', 'Paper personnel files', 'Candidate trackers', 'Joining checklists on email', 'Holiday lists pinned to a wall', 'Payslips sent one by one'];
const PLAIN: Array<[IconName, string, string]> = [
  ['users', 'It remembers everyone', 'Each person has one record: their details, documents, branch, manager and history. No more hunting through files and inboxes.'],
  ['calendar', 'It runs the monthly routine', 'Attendance, leave and salaries follow the same steps every month, so they are done the same way whoever is doing them.'],
  ['shield', 'It shows each person only their part', 'An employee sees their own record. A manager sees their team. Salaries and bank details stay with the people who need them.'],
];
const PARTS: Array<[IconName, string, string]> = [
  ['users', 'People records', 'One profile per employee: personal details, documents, education, past jobs, equipment issued, branch, department and manager.'],
  ['clock', 'Attendance', 'Check in and out, shifts and holidays, corrections approved by a manager, and a lock so numbers do not change after payroll starts.'],
  ['calendar', 'Leave', 'Leave types you define, balances that add up by themselves, half days, and approval by the right manager.'],
  ['rupee', 'Payroll', 'Salary structures, a monthly pay run with a second person approving, and a PDF payslip for every employee.'],
  ['briefcase', 'Hiring', 'Job descriptions, a daily calling sheet, interviews, placements and targets. A selected candidate becomes an employee record.'],
  ['clipboard', 'Joining and leaving', 'Checklists with due dates for new joiners and for people who leave, so nothing is forgotten.'],
  ['chart', 'Reports and imports', 'Ready-made reports you can download as CSV files, and a guided upload to bring in your existing people.'],
  ['history', 'Roles and history', 'Decide who can see and do what, by role and by branch, and keep a record of who changed what and when.'],
];
const CARE: Array<[IconName, string, string, string]> = [
  ['building', 'Your company is walled off', 'Every company\'s data is separated inside the database itself, not just hidden by the screens.', 'wall'],
  ['lock', 'Sensitive numbers stay hidden', 'PAN and bank account numbers are stored encrypted and shown with only the last four digits.', 'mask'],
  ['shield', 'Two people for anything about money', 'Salary changes, bank details and pay runs are prepared by one person and approved by another.', 'pair'],
  ['history', 'Every change leaves a trace', 'Who changed what, and when, is recorded and cannot be edited afterwards.', 'trace'],
];
const HOW: Array<[string, string, string]> = [
  ['1', 'Sign in', 'Continue with your Google account. There is no long form and no payment step.'],
  ['2', 'Pick your size', 'Choose Free, Pro, or set your own number of employees and branches. Name your company and it is created straight away.'],
  ['3', 'Bring your team', 'Add people one by one or upload a list, give each the right role, and start with attendance and leave.'],
];

export default async function Home() {
  if ((await cookies()).get('ht_session')) redirect('/dashboard');
  return (
    <>
      <RevealOnScroll />
      <section className="cv-hero">
        <div className="cv-backdrop" aria-hidden="true" />
        <ConvoyScene />
        <div className="site-wrap cv-hero-in">
          <span className="site-pill"><Icon name="sparkle" size={14} />HR and payroll for Indian companies</span>
          <h1>Your whole company,<br /><span className="cv-grad">moving together.</span></h1>
          <p className="lead">Convoy is one place to look after the people in your company: who works here, who came in today, who is on leave, what everyone is paid, and who you are hiring next.</p>
          <div className="row cv-cta">
            <Link className="btn primary lg" href="/signup">Get started free <Icon name="arrowRight" size={16} /></Link>
            <a className="btn lg" href="#tour">Take the two-minute tour</a>
          </div>
          <p className="cta-note">Free for teams of up to 10. No card needed.</p>
          <ul className="cv-gates" aria-label="What Convoy looks after">
            {GATES.map(([icon, label], i) => <li key={label} style={{ '--i': i } as React.CSSProperties}><Icon name={icon} size={16} />{label}</li>)}
          </ul>
        </div>
        <a className="cv-scroll" href="#what" aria-label="Scroll to find out what Convoy is"><Icon name="chevronDown" size={20} /></a>
      </section>

      <div className="cv-strip" aria-label="What Convoy replaces">
        <span className="cv-strip-label">Convoy replaces</span>
        <div className="cv-marquee"><ul>{[...REPLACES, ...REPLACES].map((x, i) => <li key={i} aria-hidden={i >= REPLACES.length}>{x}</li>)}</ul></div>
      </div>

      <Section id="what" title="So what is Convoy?" lead="If you have never used HR software, here it is in plain words.">
        <div className="feat-grid three">
          {PLAIN.map(([icon, t, d], i) => <article key={t} className="feat rv" style={{ '--d': `${i * 90}ms` } as React.CSSProperties}><span className="stat-ico"><Icon name={icon} size={22} /></span><h3>{t}</h3><p className="muted">{d}</p></article>)}
        </div>
      </Section>

      <Section id="tour" title="Follow one month through your company" lead="Five stops, from someone's first day to their payslip. Each one has a small working example: press the buttons." tone="alt">
        <div className="rv"><Journey /></div>
      </Section>

      <Section id="roles" title="Who are you? See your side of it" lead="Everyone signs in to the same place and sees only what is theirs.">
        <div className="rv"><RoleSwitch /></div>
      </Section>

      <Section id="features" title="Every part, at a glance" lead="Start with the basics and switch on more as you grow." tone="alt">
        <div className="feat-grid">{PARTS.map(([icon, t, d], i) => <article key={t} className="feat rv" style={{ '--d': `${(i % 4) * 70}ms` } as React.CSSProperties}><span className="stat-ico"><Icon name={icon} size={22} /></span><h3>{t}</h3><p className="muted">{d}</p></article>)}</div>
      </Section>

      <Section id="care" title="Careful with your people's information" lead="Salaries, bank accounts and identity numbers are the most private things a company holds. Convoy treats them that way.">
        <div className="care-grid">
          {CARE.map(([icon, t, d, art], i) => (
            <article key={t} className="care rv" style={{ '--d': `${i * 80}ms` } as React.CSSProperties}>
              <div className={`care-art ${art}`} aria-hidden="true">
                {art === 'wall' && <><i /><i /><i /></>}
                {art === 'mask' && <span>•••• •••• <b>4821</b></span>}
                {art === 'pair' && <><span className="avatar">M</span><em /><span className="avatar">R</span></>}
                {art === 'trace' && <><i /><i /><i /><i /></>}
              </div>
              <h3><Icon name={icon} size={18} />{t}</h3><p className="muted">{d}</p>
            </article>
          ))}
        </div>
        <p className="care-note rv"><Icon name="info" size={16} />Good to know: Convoy works out salaries and produces payslips, but it does not move money from your bank. Tax and provident fund rules are set up with you and approved before they are used.</p>
      </Section>

      <Section id="how" title="Up and running in three steps" lead="No long project and no sales call needed to begin." tone="alt">
        <div className="how-grid">{HOW.map(([n, t, d], i) => <article key={n} className="how rv" style={{ '--d': `${i * 90}ms` } as React.CSSProperties}><span className="how-n">{n}</span><h3>{t}</h3><p className="muted">{d}</p></article>)}</div>
      </Section>

      <Section id="pricing" title="Simple plans" lead="Pick the one that fits your size. Move up any time.">
        <PlanCards />
        <p className="muted" style={{ textAlign: 'center', marginTop: 18 }}>Prices in rupees, billed monthly. <Link href="/pricing">Compare plans in detail →</Link></p>
      </Section>

      <div className="site-sec alt" style={{ padding: 0 }}><PlanBuilderSection /></div>

      <Section id="faq" title="Questions, answered"><Faq /></Section>

      <section className="site-final cv-final"><div className="site-wrap"><h2>Ready to get everyone moving together?</h2><p>Start free in about a minute. Add payroll and hiring when you need them.</p>
        <div className="row" style={{ justifyContent: 'center', gap: 12 }}><Link className="btn primary lg" href="/signup">Get started free</Link><Link className="btn lg" href="/login">I already have an account</Link></div></div></section>
    </>
  );
}
