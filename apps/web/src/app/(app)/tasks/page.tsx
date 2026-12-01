import Link from 'next/link';
import { TASK_PRIORITIES, type CandidateView, type MyTaskItem } from '@humantech/contracts';
import { can, load, loadPaged, type PageProps } from '@/lib/data';
import { ActionButton, ActionForm, Callout, Card, Empty, NoAccess, Page, Pill, Table, Tabs, Tiles, fmtDateTime, humanize } from '@/components/ui';

export const metadata = { title: 'My tasks' };

const SOURCE: Record<MyTaskItem['source'], string> = { task: 'To-do', follow_up: 'Follow-up', interview: 'Interview', checklist: 'Checklist' };

export default async function Tasks({ searchParams }: PageProps) {
  const sp = await searchParams;
  const show = sp.show === 'done' ? 'done' : 'open';
  const items = await load<MyTaskItem[]>('/me/tasks', { show });
  if (items === null) return <Page title="My tasks" sp={sp}><NoAccess what="a task list" /></Page>;
  const own = await can('task.manage_own');
  const candidates = own && (await can('candidate.read')) ? ((await loadPaged<CandidateView>('/candidates', { mine: 'true', limit: '100' }))?.rows ?? []) : [];
  const back = `/tasks${show === 'done' ? '?show=done' : ''}`;
  const overdue = items.filter((i) => i.overdue).length;
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const dueToday = items.filter((i) => !i.done && i.dueAt && new Date(Date.parse(i.dueAt) + 5.5 * 3_600_000).toISOString().slice(0, 10) === today).length;
  return (
    <Page title="My tasks" sub="Everything on your plate in one list: your own to-dos, candidate follow-ups, interviews this week and checklist items assigned to you. Overdue items are at the top." sp={sp}>
      <Tabs base="/tasks" current={show} items={[['open', 'To do'], ['done', 'Done (last 30 days)']]} />
      {show === 'open' && <Tiles items={[{ label: 'Open', value: items.length }, { label: 'Due today', value: dueToday, tone: dueToday ? 'warn' : undefined }, { label: 'Overdue', value: overdue, tone: overdue ? 'bad' : 'ok' }]} />}
      {show === 'open' && overdue > 0 && <Callout tone="warn" title={`${overdue} overdue`}><p>Finish them, or open the item to move the date.</p></Callout>}
      <Card wide>
        <Table rows={[...items].sort((a, b) => Number(b.overdue) - Number(a.overdue))} cols={[
          { h: 'What', c: (i) => <div className="stack">{i.href ? <Link href={i.href}>{i.title}</Link> : <strong>{i.title}</strong>}{i.detail && <span className="muted">{i.detail}</span>}</div> },
          { h: 'Kind', c: (i) => <Pill tag>{SOURCE[i.source]}</Pill> },
          { h: 'Due', c: (i) => i.dueAt ? <span style={i.overdue ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>{fmtDateTime(i.dueAt)}{i.overdue ? ' · overdue' : ''}</span> : <span className="muted">No date</span> },
          { h: 'Priority', c: (i) => i.priority === 'normal' ? <span className="muted">Normal</span> : <Pill tone={i.priority === 'high' ? 'warn' : undefined}>{humanize(i.priority)}</Pill> },
          { h: '', c: (i) => <TaskActions i={i} back={back} /> },
        ]} empty={<Empty icon="listCheck" title={show === 'done' ? 'Nothing finished in the last 30 days' : 'Nothing to do right now'}>{show === 'done' ? 'Items you complete appear here for 30 days.' : 'Add a to-do below. Follow-ups you set on candidates and interviews you schedule show up here by themselves.'}</Empty>} />
      </Card>
      {own && show === 'open' && (
        <Card title="Add a to-do" desc="A reminder for yourself. Only you can see it.">
          <ActionForm path="/me/tasks" back={back} ok="Added to your tasks" button="Add to-do" fields={[
            { name: 's:title', label: 'What needs doing', required: true, maxLength: 200, placeholder: 'For example: send the JD to the client' },
            { name: 't:dueAt', label: 'Due', kind: 'datetime-local', hint: 'Optional. India time.' },
            { name: 's:priority', label: 'Priority', kind: 'select', required: true, value: 'normal', options: TASK_PRIORITIES.map((p) => [p, humanize(p)]) },
            ...(candidates.length ? [{ name: 's:candidateId', label: 'About a candidate', kind: 'select' as const, options: candidates.map((c) => [c.id, `${c.firstName} ${c.lastName ?? ''} (${c.candidateCode})`] as [string, string]), hint: 'Optional: links the to-do to their page.' }] : []),
            { name: 's:notes', label: 'Notes', kind: 'textarea', maxLength: 2000 },
          ]} />
        </Card>
      )}
    </Page>
  );
}

function TaskActions({ i, back }: { i: MyTaskItem; back: string }) {
  if (i.source === 'task') {
    return (
      <div className="row">
        {i.done
          ? <ActionButton path={`/me/tasks/${i.id}/reopen`} back={back} ok="Moved back to your list" button="Reopen" />
          : <ActionButton path={`/me/tasks/${i.id}/complete`} back={back} ok="Done" button="Done" tone="primary" />}
        <ActionButton method="DELETE" path={`/me/tasks/${i.id}`} back={back} ok="To-do deleted" button="Delete" tone="danger" confirm="Delete this to-do? This cannot be undone." />
      </div>
    );
  }
  if (i.source === 'follow_up' && !i.done) return <ActionButton path={`/candidate-activities/${i.id}/complete`} back={back} ok="Follow-up done" button="Done" tone="primary" />;
  return i.href ? <Link className="btn sm" href={i.href}>Open</Link> : null;
}
