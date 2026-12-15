import Link from 'next/link';
import {
  PERIODS,
  REPORT_KEYS,
  type ExportView,
  type Period,
  type RecruiterReport,
  type ReportResult,
} from '@convoy/contracts';
import { can, load, type PageProps } from '@/lib/data';
import {
  ActionForm,
  Card,
  Empty,
  Page,
  Pill,
  Table,
  Tiles,
  fmtDate,
  fmtDateTime,
  fmtMonth,
  humanize,
  inr,
  NoAccess,
} from '@/components/ui';

export const metadata = { title: 'Reports' };
type Cat = { key: string; title: string; canExport: boolean; canRequestExport?: boolean };

export default async function Reports({ searchParams }: PageProps) {
  const sp = await searchParams;
  const cat = await load<Cat[]>('/reports');
  const period: Period = PERIODS.find((k) => k === sp.period) ?? 'month';
  // A recruiter's own numbers come first: they need no reporting permission, only their own candidates.
  const mine = (await can('candidate.create'))
    ? await load<RecruiterReport>('/recruiter-report', { period })
    : null;
  if (cat === null)
    return (
      <Page
        title="Reports"
        sub={mine ? 'Your own recruiting numbers.' : 'Ready-made summaries of your people data.'}
        sp={sp}
      >
        {mine ? <MyReport r={mine} /> : <NoAccess what="reports" />}
      </Page>
    );
  const key = cat.find((c) => c.key === sp.key) ?? cat[0];
  const filters = {
    branchId: sp.branchId || undefined,
    from: sp.from || undefined,
    to: sp.to || undefined,
    asOf: sp.asOf || undefined,
    status: sp.status || undefined,
  };
  const result =
    key && REPORT_KEYS.some((k) => k === key.key)
      ? await load<ReportResult>(`/reports/${key.key}`, filters).catch(() => null)
      : null;
  const exports = (await can('export.create')) ? await load<ExportView[]>('/exports') : null;
  const back = `/reports?key=${key?.key ?? ''}`;
  return (
    <Page
      title="Reports & exports"
      sub="Pick a report to see it on screen, or export it as a CSV file to open in Excel or Google Sheets."
      sp={sp}
    >
      {mine && <MyReport r={mine} />}
      {mine && <h2 style={{ margin: '28px 0 12px' }}>Company reports</h2>}
      <nav className="chips" aria-label="Choose a report" style={{ marginBottom: 16 }}>
        {cat.map((c) => (
          <a
            key={c.key}
            aria-current={c.key === key?.key ? 'true' : undefined}
            href={`/reports?key=${c.key}`}
          >
            {c.title}
          </a>
        ))}
      </nav>
      {key && (
        <>
          <form className="row card">
            <input type="hidden" name="key" value={key.key} />
            <label>
              From
              <input type="date" name="from" defaultValue={sp.from} />
            </label>
            <label>
              To
              <input type="date" name="to" defaultValue={sp.to} />
            </label>
            <label>
              As of date
              <input type="date" name="asOf" defaultValue={sp.asOf} />
            </label>
            {key.key === 'asset_register' ? (
              <label>
                Where it stands
                <select name="status" defaultValue={sp.status ?? ''}>
                  <option value="">Any</option>
                  <option value="with_employee">With the employee</option>
                  <option value="awaiting_acknowledgement">
                    Waiting for the employee to confirm
                  </option>
                  <option value="overdue">Overdue: past its due-back date</option>
                  <option value="returned">Returned</option>
                </select>
              </label>
            ) : (
              <label>
                Status
                <input name="status" defaultValue={sp.status} placeholder="e.g. active" />
              </label>
            )}
            <button className="btn">Apply filters</button>
            <span className="hint" style={{ flexBasis: '100%' }}>
              All filters are optional. Each report uses the ones that make sense for it.
            </span>
          </form>
          {result === null ? (
            <Card wide>
              <Empty icon="chart" title="This report could not be run">
                These filters do not fit this report. Clear them and try again.
              </Empty>
            </Card>
          ) : (
            <Card
              title={result.title}
              wide
              action={
                key.canExport ? (
                  <ActionForm
                    inline
                    path="/exports"
                    back={back}
                    ok="Export started. Download it from “My exports” below."
                    button="Export to CSV"
                    values={{
                      's:reportKey': key.key,
                      ...Object.fromEntries(
                        Object.entries(filters)
                          .filter(([, v]) => v)
                          .map(([k, v]) => [`s:filters.${k}`, v as string]),
                      ),
                    }}
                  />
                ) : key.canRequestExport ? (
                  <ActionForm
                    inline
                    path="/export-requests"
                    back="/export-requests"
                    ok="Request sent. Waiting for confirmation."
                    button="Ask to export"
                    values={{ 's:reportKey': key.key }}
                  />
                ) : undefined
              }
            >
              <Table
                rows={result.rows}
                cols={result.columns.map((c) => ({
                  h: c.label,
                  c: (r: Record<string, string | number | null>) => String(r[c.key] ?? '—'),
                }))}
                empty={
                  <Empty icon="chart" title="Nothing to report">
                    No data matches yet.
                  </Empty>
                }
              />
              {result.truncated && (
                <p className="muted" style={{ marginTop: 12 }}>
                  Only the first rows are shown here. Export the report to get all of them.
                </p>
              )}
            </Card>
          )}
        </>
      )}
      {exports && (
        <Card
          title="My exports"
          desc="Exports are prepared in the background. Refresh this page if one is still being prepared."
          wide
        >
          <Table
            rows={exports}
            cols={[
              { h: 'Report', c: (e) => humanize(e.reportKey) },
              { h: 'Created', c: (e) => fmtDateTime(e.createdAt) },
              { h: 'Rows', right: true, c: (e) => e.rowCount ?? '—' },
              {
                h: 'Status',
                c: (e) => (
                  <Pill
                    tone={e.status === 'completed' ? 'ok' : e.status === 'failed' ? 'bad' : 'warn'}
                  >
                    {e.status === 'completed'
                      ? 'Ready'
                      : e.status === 'failed'
                        ? 'Failed'
                        : 'Being prepared'}
                  </Pill>
                ),
              },
              {
                h: '',
                c: (e) =>
                  e.status === 'completed' && (
                    <a className="btn" href={`/dl/export/${e.id}`}>
                      Download CSV
                    </a>
                  ),
              },
            ]}
            empty={
              <Empty icon="download" title="No exports yet">
                Run a report above and press “Export to CSV”.
              </Empty>
            }
          />
        </Card>
      )}
    </Page>
  );
}

const PERIOD_LABEL: Record<Period, string> = {
  month: 'This month',
  quarter: 'This quarter',
  half_year: 'This half-year',
  year: 'This year',
};

/** One measure as horizontal bars, a month per row: readable on a phone and by a screen reader, with the figure beside each bar. */
function Bars({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ label: string; value: number; text?: string }>;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div>
      <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>{title}</h3>
      <div className="mini-bars" role="list" aria-label={title}>
        {rows.map((r) => (
          <div className="mb-row" role="listitem" key={r.label}>
            <span className="muted">{r.label}</span>
            <span className="mb-track" aria-hidden="true">
              <span style={{ width: `${Math.round((r.value / max) * 100)}%` }} />
            </span>
            <span className="mb-val">{r.text ?? r.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The recruiter's own report. Calls are the calls they logged; interested are calls that ended "interested";
 * placements, target and earnings use exactly the dashboard's definitions, so the two never disagree.
 */
function MyReport({ r }: { r: RecruiterReport }) {
  const t = r.totals;
  const month = (m: string) => fmtMonth(m);
  const rate = t.calls
    ? `${Math.round((t.interested / t.calls) * 100)}% of calls`
    : 'No calls logged';
  return (
    <>
      <nav className="period-tabs" aria-label="Period">
        {PERIODS.map((k) => (
          <Link
            key={k}
            href={`/reports?period=${k}`}
            aria-current={k === r.period ? 'page' : undefined}
          >
            {PERIOD_LABEL[k]}
          </Link>
        ))}
      </nav>
      <Card
        title="My recruiting report"
        desc={`${fmtDate(r.from)} to ${fmtDate(r.to)}. Only your own work is counted.`}
        wide
      >
        <Tiles
          items={[
            { label: 'Calls made', value: t.calls, tone: 'strong' },
            { label: `Interested (${rate})`, value: t.interested },
            { label: 'Interviews', value: t.interviews },
            { label: 'Placements', value: t.placements, tone: t.placements ? 'ok' : undefined },
            {
              label: 'Target achieved',
              value: t.target ? `${t.achievementPercent}%` : 'No target set',
              tone: t.target && (t.achievementPercent ?? 0) >= 100 ? 'ok' : undefined,
            },
            { label: 'Earned (approved or paid)', value: inr(t.earned) },
          ]}
        />
        <div
          className="grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: 24,
            margin: '20px 0',
          }}
        >
          <Bars
            title="Calls made"
            rows={r.months.map((m) => ({ label: month(m.month), value: m.calls }))}
          />
          <Bars
            title="Interested"
            rows={r.months.map((m) => ({ label: month(m.month), value: m.interested }))}
          />
          <Bars
            title="Interviews"
            rows={r.months.map((m) => ({ label: month(m.month), value: m.interviews }))}
          />
          <Bars
            title="Placements"
            rows={r.months.map((m) => ({
              label: month(m.month),
              value: m.placements,
              text: m.target ? `${m.placements}/${m.target}` : String(m.placements),
            }))}
          />
          <Bars
            title="Earned"
            rows={r.months.map((m) => ({
              label: month(m.month),
              value: Number(m.earned),
              text: inr(m.earned),
            }))}
          />
        </div>
        <Table
          rows={r.months}
          cols={[
            { h: 'Month', c: (m) => month(m.month) },
            { h: 'Calls made', right: true, c: (m) => m.calls },
            { h: 'Interested', right: true, c: (m) => m.interested },
            { h: 'Interviews', right: true, c: (m) => m.interviews },
            { h: 'Placements', right: true, c: (m) => <strong>{m.placements}</strong> },
            { h: 'Target', right: true, c: (m) => m.target || '—' },
            {
              h: 'Achieved',
              right: true,
              c: (m) => (m.target ? `${Math.round((m.placements / m.target) * 100)}%` : '—'),
            },
            { h: 'Earned', right: true, c: (m) => inr(m.earned) },
          ]}
          foot={
            <tr>
              <th scope="row">Total</th>
              <td className="num">{t.calls}</td>
              <td className="num">{t.interested}</td>
              <td className="num">{t.interviews}</td>
              <td className="num">
                <strong>{t.placements}</strong>
              </td>
              <td className="num">{t.target || '—'}</td>
              <td className="num">{t.target ? `${t.achievementPercent}%` : '—'}</td>
              <td className="num">{inr(t.earned)}</td>
            </tr>
          }
        />
        <ul className="definitions">
          <li>
            <b>Calls made</b>: calls you logged on the calling sheet or a candidate&apos;s page.{' '}
            <b>Interested</b>: those that ended “Interested”.
          </li>
          <li>
            <b>Interviews</b>: interviews of your candidates scheduled in the month, not counting
            cancelled ones or no-shows.
          </li>
          <li>
            <b>Placements</b>: your candidates who joined in the month. <b>Earned</b>: incentives,
            bonus and rewards approved or paid, by the date they are for.
          </li>
        </ul>
      </Card>
    </>
  );
}
