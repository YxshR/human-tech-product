import Link from 'next/link';
import { PERIODS, type PerformanceView, type Period } from '@humantech/contracts';
import { load } from '@/lib/data';
import { Card, StatGrid, Table, Tiles, fmtDate, fmtMonth, inr } from '@/components/ui';

const PERIOD_LABEL: Record<Period, string> = { month: 'This month', quarter: 'This quarter', half_year: 'This half-year', year: 'This year' };

/**
 * The recruiter's own numbers for a period. Closures are counted when a candidate joins; "pending" counts are as of
 * right now, whatever period is chosen, because they are work still in progress.
 */
export async function RecruiterPerformance({ period, base }: { period: Period; base: string }) {
  const p = await load<PerformanceView>('/recruiter-performance', { period });
  if (!p) return null;
  const pct = p.achievementPercent;
  const tone = pct === null ? '' : pct >= 100 ? 'ok' : pct >= 50 ? '' : 'warn';
  const range = `${fmtDate(p.from)} to ${fmtDate(p.to)}`;
  return (
    <>
      <nav className="period-tabs" aria-label="Period">
        {PERIODS.map((k) => <Link key={k} href={`${base}?period=${k}`} aria-current={k === period ? 'page' : undefined}>{PERIOD_LABEL[k]}</Link>)}
      </nav>
      <StatGrid items={[
        { label: 'Successful closures', value: p.closures, icon: 'check', tone: 'ok', href: '/recruitment?tab=placements', sub: `Joined, ${range}` },
        { label: 'Pending closures', value: p.pendingClosures, icon: 'clock', tone: p.pendingClosures ? 'warn' : undefined, href: '/recruitment?tab=pipeline&stage=selected_offer', sub: 'Selected or offered, not joined yet' },
        { label: 'Pending selection', value: p.pendingSelection, icon: 'users', tone: 'info', href: '/recruitment?tab=pipeline', sub: 'With the client or interviewing' },
        { label: 'Target', value: p.target ?? '—', icon: 'target', sub: p.target === null ? 'No target set for this period' : `${p.closures} of ${p.target} achieved` },
      ]} />
      <Card title={`Target achievement · ${PERIOD_LABEL[period].toLowerCase()}`} desc={p.target === null ? 'Your manager has not set a target for this period yet.' : `${p.closures} closure${p.closures === 1 ? '' : 's'} against a target of ${p.target}.`} wide>
        <div className={`progress ${tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(pct ?? 0, 100)} aria-label="Target achieved">
          <span style={{ width: `${Math.min(pct ?? 0, 100)}%` }} />
        </div>
        <p className="muted" style={{ margin: 0 }}>{pct === null ? 'Progress appears once a target is set.' : pct >= 100 ? `Target reached: ${pct}%. Well done!` : `${pct}% of the target, ${Math.max((p.target ?? 0) - p.closures, 0)} to go.`}</p>
        {p.months.length > 1 && (
          <div style={{ marginTop: 16 }}>
            <Table rows={p.months} cols={[
              { h: 'Month', c: (m) => fmtMonth(m.month) },
              { h: 'Target', right: true, c: (m) => m.target ?? '—' },
              { h: 'Closures', right: true, c: (m) => <strong>{m.closures}</strong> },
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
      <Card title="What you have earned" desc={`Recorded by your company for ${range}. Paid separately from salary unless your company says otherwise.`} wide>
        <div className="money-tiles">
          <Tiles items={[
            { label: 'Incentives', value: inr(p.earnings.incentive), tone: 'strong' },
            { label: 'Bonus', value: inr(p.earnings.bonus) },
            { label: 'Rewards', value: inr(p.earnings.reward) },
          ]} />
        </div>
        <p style={{ margin: '12px 0 0' }}><Link href="/recruitment?tab=earnings">See every entry</Link></p>
      </Card>
    </>
  );
}
