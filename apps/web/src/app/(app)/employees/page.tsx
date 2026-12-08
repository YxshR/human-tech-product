import Link from 'next/link';
import type { EmployeeView, PendingBankView } from '@convoy/contracts';
import { can, load, loadOrMfa, loadPaged, type PageProps } from '@/lib/data';
import { TwoStepNotice } from '@/components/two-step-notice';
import { Avatar, Card, Empty, NoAccess, Page, Pager, Pill, Table, Tabs, fmtDate, fmtDateTime, humanize } from '@/components/ui';
import { Icon } from '@/components/icons';

export const metadata = { title: 'Employees' };
type View = 'current' | 'former' | 'all';
const VIEW_STATUSES: Record<View, string[]> = {
  current: ['onboarding', 'active', 'probation', 'on_notice'], former: ['exited', 'archived'],
  all: ['onboarding', 'active', 'probation', 'on_notice', 'exited', 'archived'],
};

export default async function Employees({ searchParams }: PageProps) {
  const sp = await searchParams;
  const view: View = sp.view === 'former' || sp.view === 'all' ? sp.view : 'current';
  const status = VIEW_STATUSES[view].includes(sp.status ?? '') ? sp.status : undefined;
  const res = await loadPaged<EmployeeView>('/employees', { q: sp.q, cursor: sp.cursor, status, view, limit: '25' });
  const counts = await load<{ current: number; former: number; total: number }>('/employees/summary');
  const create = await can('employee.create'); const importer = await can('import.create');
  const filtered = !!(sp.q || status);
  const label = (v: View, text: string) => (counts ? `${text} (${counts[v === 'all' ? 'total' : v]})` : text);
  const bankQueue = (await can('employee.verify_bank')) ? await loadOrMfa<PendingBankView[]>('/bank-details/pending') : null;
  const pendingBank = Array.isArray(bankQueue) ? bankQueue : [];
  return (
    <Page title="Employees" sub="The people who work here now, and under Former employees, those who have left. Open a person to see their details, documents, salary and leave." sp={sp}
      actions={<>{importer && <Link className="btn" href="/imports"><Icon name="upload" size={16} />Import from CSV</Link>}{create && <Link className="btn primary" href="/employees/new"><Icon name="plus" size={16} />Add employee</Link>}</>}>
      {bankQueue === 'mfa' && <TwoStepNotice back="/employees" what="see and verify bank accounts waiting for checks" />}
      {pendingBank.length > 0 && (
        <Card wide title={`Bank accounts waiting for verification (${pendingBank.length})`} desc="Open the employee, check the account against their cancelled cheque under Documents, then verify or reject it. You cannot verify an account you entered yourself.">
          <Table rows={pendingBank} cols={[
            { h: 'Employee', c: (b) => <div className="stack"><Link href={`/employees/${b.employeeId}?tab=ids`}>{b.employeeName}</Link><span className="muted">{b.employeeNumber}{b.branch ? ` · ${b.branch}` : ''}</span></div> },
            { h: 'Account holder', c: (b) => b.accountHolderName }, { h: 'Account', c: (b) => `${b.accountNumberMasked}${b.bankName ? ` · ${b.bankName}` : ''}` },
            { h: 'From', c: (b) => fmtDate(b.effectiveFrom) }, { h: 'Submitted', c: (b) => fmtDateTime(b.submittedAt) },
            { h: '', c: (b) => (b.enteredByYou ? <span className="muted">Entered by you: someone else verifies</span> : <Link className="btn sm" href={`/employees/${b.employeeId}?tab=ids`}>Review</Link>) },
          ]} />
        </Card>
      )}
      {res === null ? <NoAccess what="the employee directory" /> : (
        <>
          <Tabs base="/employees" param="view" current={view} items={[['current', label('current', 'Current employees')], ['former', label('former', 'Former employees')], ['all', label('all', 'Everyone')]]} />
          <form className="row card" role="search">
            <input type="hidden" name="view" value={view} />
            <label>Search<input name="q" type="search" defaultValue={sp.q} placeholder="Name, employee number or email" /></label>
            <label>Status
              <select name="status" defaultValue={status ?? ''}>
                <option value="">{view === 'current' ? 'Any current status' : view === 'former' ? 'Left or archived' : 'Any status'}</option>
                {VIEW_STATUSES[view].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
              </select>
            </label>
            <button className="btn">Search</button>
            {filtered && <Link className="btn ghost" href={`/employees?view=${view}`}>Clear</Link>}
          </form>
          <Card wide>
            <Table caption="Employees" rows={res.rows} cols={[
              { h: 'Name', c: (e) => { const n = `${e.firstName} ${e.lastName ?? ''}`.trim(); return <span className="cell-main"><Avatar name={n} size="sm" soft /><span><Link href={`/employees/${e.id}`}>{n}</Link></span></span>; } },
              { h: 'Employee no.', c: (e) => e.employeeNumber }, { h: 'Work email', c: (e) => e.workEmail ?? <span className="muted">Not set</span> }, { h: 'Type', c: (e) => humanize(e.employmentType) },
              { h: 'Status', c: (e) => <Pill>{e.employmentStatus}</Pill> },
              { h: '', c: (e) => <Link className="btn" href={`/employees/${e.id}`} aria-label={`Open ${`${e.firstName} ${e.lastName ?? ''}`.trim()}`}>Open</Link> },
            ]} empty={filtered
              ? <Empty icon="search" title="No one matches" action={<Link className="btn" href={`/employees?view=${view}`}>Clear search</Link>}>Try a different name or number, or clear the filters.</Empty>
              : view === 'former'
                ? <Empty icon="users" title="No former employees">People who leave the company, or whom you archive, are listed here with their records kept.</Empty>
                : <Empty icon="users" title="No employees yet" action={create ? <Link className="btn primary" href="/employees/new">Add your first employee</Link> : undefined}>People you add appear here.</Empty>} />
          </Card>
          <Pager base="/employees" query={{ q: sp.q, status, view }} nextCursor={res.next} started={!!sp.cursor} />
        </>
      )}
    </Page>
  );
}
