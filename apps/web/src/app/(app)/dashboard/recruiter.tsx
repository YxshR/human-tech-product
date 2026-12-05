import Link from 'next/link';
import { PERIODS, type IncentiveRules, type PerformanceView, type Period } from '@convoy/contracts';
import { load } from '@/lib/data';
import { Card, StatGrid, Table, Tiles, fmtDate, fmtMonth, humanize, inr } from '@/components/ui';

const PERIOD_LABEL: Record<Period, string> = { month: 'This month', quarter: 'This quarter', half_year: 'This half-year', year: 'This year' };

/**
 * The recruiter's own numbers for a period. Closures are counted when a candidate joins; "pending" counts are as of
 * right now, whatever period is chosen, because they are work still in progress.
 */
export async function RecruiterPerformance({ period, base }: { period: Period; base: string }) {
  const p = await load<PerformanceView>('/recruiter-performance', { period });
  if (!p) return null;
  const days = (await load<IncentiveRules>('/incentive-rules'))?.eligibilityDays ?? 90;
  const pct = p.achievementPercent;
  const tone = pct === null ? '' : pct >= 100 ? 'ok' : pct >= 50 ? '' : 'warn';
  const range = `${fmtDate(p.from)} to ${fmtDate(p.to)}`;
  // A target of zero is no target: there is nothing to measure against, and nothing to divide by.
  const hasTarget = !!p.target;
  const over = hasTarget ? Math.max(p.closures - p.target!, 0) : 0;
  const money = (v: string) => Math.round(Number(v) * 100);
  const waiting = p.earningsByStatus.reduce((n, r) => n + money(r.pending) + money(r.eligible), 0);
  return (
    <>
      <nav className="period-tabs" aria-label="Period">
        {PERIODS.map((k) => <Link key={k} href={`${base}?period=${k}`} aria-current={k === period ? 'page' : undefined}>{PERIOD_LABEL[k]}</Link>)}
      </nav>
      <StatGrid items={[
        { label: 'Successful closures', value: p.closures, icon: 'check', tone: 'ok', href: '/recruitment?tab=placements', sub: `Joined, ${range}` },
        { label: 'Pending closures', value: p.pendingClosures, icon: 'clock', tone: p.pendingClosures ? 'warn' : undefined, href: '/recruitment?tab=pipeline&stage=selected_offer', sub: 'Selected or offered, not joined yet' },
        { label: 'Pending selection', value: p.pendingSelection, icon: 'users', tone: 'info', href: '/recruitment?tab=pipeline', sub: 'With the client or interviewing' },
        { label: 'Target', value: p.target || 'No target set', icon: 'target', sub: !p.target ? 'Your manager sets it for each month' : over > 0 ? `${p.closures} achieved, ${over} over target` : `${p.closures} achieved, ${p.remaining} remaining` },
      ]} />
      <Card title={`Target achievement · ${PERIOD_LABEL[period].toLowerCase()}`} desc={!hasTarget ? 'Your manager has not set a target for this period yet.' : `${p.closures} closure${p.closures === 1 ? '' : 's'} against a target of ${p.target}.`} wide>
        {hasTarget ? (
          <>
            <div className="progress-meta">
              <span>Target <b>{p.target}</b></span><span>Achieved <b>{p.closures}</b></span><span>Remaining <b>{p.remaining}</b></span>
              <span>{over > 0 ? <span className="over-target">{pct}% · {over} over target</span> : <b>{pct}%</b>}</span>
            </div>
            {/* The bar stops at 100% so it never overflows; the real figure is in the text beside it. */}
            <div className={`progress ${tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(pct ?? 0, 100)} aria-valuetext={`${p.closures} of ${p.target} closures, ${pct}%`} aria-label="Target achieved">
              <span style={{ width: `${Math.min(pct ?? 0, 100)}%` }} />
            </div>
            <p className="muted" style={{ margin: 0 }}>{(pct ?? 0) >= 100 ? (over > 0 ? `Target passed by ${over}: ${pct}% achieved. Well done!` : 'Target reached. Well done!') : `${pct}% of the target, ${p.remaining} to go.`}</p>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}><b>No target set.</b> You have {p.closures} closure{p.closures === 1 ? '' : 's'} in this period. Progress appears once a target is set.</p>
        )}
        {p.months.length > 1 && (
          <div style={{ marginTop: 16 }}>
            <Table rows={p.months} cols={[
              { h: 'Month', c: (m) => fmtMonth(m.month) },
              { h: 'Target', right: true, c: (m) => m.target ?? '—' },
              { h: 'Closures', right: true, c: (m) => <strong>{m.closures}</strong> },
              { h: 'Remaining', right: true, c: (m) => (m.target ? Math.max(m.target - m.closures, 0) : '—') },
              { h: 'Achieved', right: true, c: (m) => (m.target ? `${Math.round((m.closures / m.target) * 100)}%` : '—') },
            ]} />
          </div>
        )}
        <ul className="definitions">
          <li><b>Successful closure</b>: a candidate you recruit who joined during the period.</li>
          <li><b>Pending closure</b>: selected or offered, waiting to join (as of today).</li>
          <li><b>Pending selection</b>: submitted to the client or in interviews (as of today).</li>
        </ul>
      </Card>
      <Card title="Incentives, bonus and rewards" desc={`Entries dated ${range}. “Earned” is what your company has approved or paid. Money that is still pending or awaiting approval is shown separately and is not counted as earned.`} wide>
        <div className="money-tiles">
          <Tiles items={[
            { label: 'Incentives earned', value: inr(p.earnings.incentive), tone: 'strong' },
            { label: 'Bonus earned', value: inr(p.earnings.bonus) },
            { label: 'Rewards earned', value: inr(p.earnings.reward) },
            ...(waiting > 0 ? [{ label: 'Pending or awaiting approval', value: inr((waiting / 100).toFixed(2)), tone: 'warn' as const }] : []),
          ]} />
        </div>
        <div style={{ marginTop: 16 }}>
          <Table rows={p.earningsByStatus} cols={[
            { h: 'Kind', c: (r) => <strong>{humanize(r.kind)}</strong> },
            { h: 'Pending', right: true, c: (r) => inr(r.pending) },
            { h: 'Eligible, awaiting approval', right: true, c: (r) => inr(r.eligible) },
            { h: 'Approved, not paid yet', right: true, c: (r) => inr(r.approved) },
            { h: 'Paid', right: true, c: (r) => <strong>{inr(r.paid)}</strong> },
          ]} />
        </div>
        <ul className="definitions">
          <li><b>Pending</b>: recorded, waiting for its eligibility date ({days} days after the candidate joined).</li>
          <li><b>Eligible</b>: the date has come; waiting for your company to approve it.</li>
          <li><b>Approved</b>: confirmed by your company, not paid yet. <b>Paid</b>: your company has marked it as paid.</li>
        </ul>
        <p style={{ margin: '12px 0 0' }}><Link href="/recruitment?tab=earnings">See every entry</Link> · <Link href={`/reports?period=${period}`}>Open my report</Link></p>
      </Card>
    </>
  );
}
