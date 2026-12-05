import Link from 'next/link';
import { TASK_LEVEL_NAME, TASK_PRIORITIES, TASK_REACH, TASK_UP_TO, type AssignedTaskView, type OrgItemView, type CandidateView, type MyTaskItem, type TaskAssignee, type TaskRuleView } from '@convoy/contracts';
import { can, employeeOptions, load, loadPaged, type PageProps, type Sp } from '@/lib/data';
import { uploadTaskFile } from '@/lib/actions';
import { SubmitButton } from '@/components/submit-button';
import { ActionButton, ActionForm, Callout, Card, Details, Empty, NoAccess, Page, Pill, Table, Tabs, Tiles, fmtDateTime, humanize, inr } from '@/components/ui';

const SUB = 'Everything on your plate in one list: tasks given to you, your own to-dos, candidate follow-ups, interviews this week and checklist items. Overdue items are at the top.';

export const metadata = { title: 'My tasks' };

const SOURCE: Record<MyTaskItem['source'], string> = { task: 'To-do', follow_up: 'Follow-up', interview: 'Interview', checklist: 'Checklist' };

export default async function Tasks({ searchParams }: PageProps) {
  const sp = await searchParams;
  const assign = await can('task.assign');
  const tabs: Array<[string, string]> = [['open', 'To do'], ['done', 'Done (last 30 days)'], ...(assign ? [['given', 'Given by me'] as [string, string]] : [])];
  if (assign && sp.show === 'given') return <Page title="My tasks" sub={SUB} sp={sp}><Tabs base="/tasks" param="show" current="given" items={tabs} /><Given sp={sp} all={sp.scope === 'all' && (await can('task.manage_all'))} everyone={await can('task.manage_all')} /></Page>;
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
    <Page title="My tasks" sub={SUB} sp={sp}>
      <Tabs base="/tasks" param="show" current={show} items={tabs} />
      {show === 'open' && <Tiles items={[{ label: 'Open', value: items.length }, { label: 'Due today', value: dueToday, tone: dueToday ? 'warn' : undefined }, { label: 'Overdue', value: overdue, tone: overdue ? 'bad' : 'ok' }]} />}
      {show === 'open' && overdue > 0 && <Callout tone="warn" title={`${overdue} overdue`}><p>Finish them, or open the item to move the date.</p></Callout>}
      <Card wide>
        <Table rows={[...items].sort((a, b) => Number(b.overdue) - Number(a.overdue))} cols={[
          { h: 'What', c: (i) => <div className="stack">{i.href ? <Link href={i.href}>{i.title}</Link> : <strong>{i.title}</strong>}{i.detail && <span className="muted">{i.detail}</span>}{i.assignedBy && <span className="muted">Given by {i.assignedBy}</span>}{i.bonusAmount && <span className="muted">Bonus on completion: {inr(i.bonusAmount)}, once it is approved</span>}{i.attachmentName && <a href={`/dl/task/${i.id}`}>Attached: {i.attachmentName}</a>}</div> },
          { h: 'Kind', c: (i) => <Pill tag>{i.assignedBy ? 'Assigned' : SOURCE[i.source]}</Pill> },
          { h: 'Due', c: (i) => i.dueAt ? <span style={i.overdue ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>{fmtDateTime(i.dueAt)}{i.overdue ? ' · overdue' : ''}</span> : <span className="muted">No date</span> },
          { h: 'Status', c: (i) => (i.done ? <Pill tone="ok">Completed</Pill> : i.overdue ? <Pill tone="bad">Overdue</Pill> : i.inProgress ? <Pill tone="warn">In progress</Pill> : <Pill tone="info">Open</Pill>) },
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
          : !i.bonusAmount && <ActionButton path={`/me/tasks/${i.id}/complete`} back={back} ok="Done" button="Done" tone="primary" />}
        {!i.done && i.assignedBy && !i.inProgress && <ActionButton path={`/me/tasks/${i.id}/start`} back={back} ok="Marked as in progress" button="Start" />}
        {!i.done && i.assignedBy && (
          <Details summary="Done with a note">
            <ActionForm path={`/me/tasks/${i.id}/complete`} back={back} ok="Done" button="Mark done" fields={[{ name: 's:note', label: 'Note for the person who gave it', kind: 'textarea', maxLength: 1000, required: true, hint: i.bonusAmount ? 'This task carries a bonus, so say what you did. The bonus is recorded as pending and approved by a person.' : undefined }]} />
          </Details>
        )}
        {!i.done && i.assignedBy && (
          <Details summary={i.attachmentName ? 'Replace the file' : 'Attach a file'}>
            <form action={uploadTaskFile} className="form">
              <input type="hidden" name="taskId" value={i.id} /><input type="hidden" name="_back" value={back} />
              <label><span>File<span className="req" aria-hidden="true">*</span></span><input type="file" name="file" accept="application/pdf,image/jpeg,image/png" required /><span className="hint">PDF, JPG or PNG. The person who gave the task can open it.</span></label>
              <SubmitButton tone="primary">Attach</SubmitButton>
            </form>
          </Details>
        )}
        {!i.assignedBy && <ActionButton method="DELETE" path={`/me/tasks/${i.id}`} back={back} ok="To-do deleted" button="Delete" tone="danger" confirm="Delete this to-do? This cannot be undone." />}
      </div>
    );
  }
  if (i.source === 'follow_up' && !i.done) return <ActionButton path={`/candidate-activities/${i.id}/complete`} back={back} ok="Follow-up done" button="Done" tone="primary" />;
  return i.href ? <Link className="btn sm" href={i.href}>Open</Link> : null;
}

const STATUS: Record<AssignedTaskView['status'], [string, 'ok' | 'bad' | 'warn' | 'info' | undefined]> = {
  open: ['Open', 'info'], in_progress: ['In progress', 'warn'], overdue: ['Overdue', 'bad'], done: ['Completed', 'ok'], cancelled: ['Cancelled', undefined],
};
/** An ISO moment as the India-time value a date-and-time box expects. */
const localValue = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 16) : '');

/** For managers and HR: tasks they gave to other people, where each stands, and a form to give a new one. `all` shows everyone's (HR and administrators). */
const REACH: Record<(typeof TASK_REACH)[number], string> = { everyone: 'Anyone in the company', branch: 'People in their branches', team: 'Their own team', none: 'Nobody (cannot give tasks)' };
const UP_TO: Record<(typeof TASK_UP_TO)[number], string> = { anyone: 'Any level', same_or_below: 'Their own level and below', below: 'Only levels below theirs' };

/** Which roles can give tasks, and to whom. Everyone who gives tasks can read it; a company administrator changes it. */
async function Rules({ back }: { back: string }) {
  const [rules, manage] = await Promise.all([load<TaskRuleView[]>('/tasks/rules'), can('task.manage_rules')]);
  if (!rules || rules.length === 0) return null;
  return (
    <Card wide title="Who can give tasks to whom" desc="Each role reaches a group of people, up to a level of seniority. Levels, from the top: company administrators, HR, managers (store and department), staff. A person with more than one role can do what any of their roles allows. “Own team” means the people who report to them and the people in their department.">
      <Table rows={rules} cols={[
        { h: 'Role', c: (r) => <strong>{r.roleName}</strong> },
        { h: 'Level', c: (r) => TASK_LEVEL_NAME[r.level] ?? 'Staff' },
        { h: 'Can give tasks to', c: (r) => REACH[r.reach] },
        { h: 'How senior', c: (r) => (r.reach === 'none' ? <span className="muted">—</span> : UP_TO[r.upTo]) },
        { h: '', c: (r) => (r.locked ? <span className="muted">Always anyone</span> : r.custom ? <Pill tone="info">Changed by your company</Pill> : <span className="muted">Standard</span>) },
        { h: '', c: (r) => manage && !r.locked && (
          <Details summary="Change">
            <ActionForm method="PUT" path={`/tasks/rules/${r.roleKey}`} back={back} ok={`Rule for ${r.roleName} saved`} button="Save" fields={[
              { name: 's:reach', label: 'Can give tasks to', kind: 'select', required: true, value: r.reach, options: TASK_REACH.map((k) => [k, REACH[k]]) },
              { name: 's:upTo', label: 'How senior the other person may be', kind: 'select', required: true, value: r.upTo, options: TASK_UP_TO.map((k) => [k, UP_TO[k]]), hint: 'Tasks already given are not changed.' },
            ]} />
          </Details>
        ) },
      ]} />
      {manage && <p className="hint" style={{ marginTop: 10 }}>To let another role give tasks at all, give it the “Give tasks” permission under <Link href="/access?tab=roles">Users &amp; roles</Link>; it then appears here.</p>}
    </Card>
  );
}

async function Given({ sp, all, everyone }: { sp: Sp; all: boolean; everyone: boolean }) {
  const status = (['open', 'in_progress', 'overdue', 'done', 'cancelled'] as const).find((s) => s === sp.status);
  const person = sp.person && /^[0-9a-f-]{36}$/.test(sp.person) ? sp.person : undefined;
  const team = sp.team && /^[0-9a-f-]{36}$/.test(sp.team) ? sp.team : undefined;
  const [rows, people, mine, teams, bonus, staff] = await Promise.all([
    load<AssignedTaskView[]>('/tasks/assigned', { scope: all ? 'all' : 'mine', status, userId: person, departmentId: team }), load<TaskAssignee[]>('/tasks/assignees'),
    (await can('candidate.read')) ? loadPaged<CandidateView>('/candidates', { mine: 'true', limit: '100' }) : null,
    (await can('org.read')) ? load<OrgItemView[]>('/org/departments') : null, can('recruiter.manage_performance'),
    (await can('employee.read')) ? employeeOptions() : [],
  ]);
  if (rows === null) return <NoAccess what="tasks you gave" />;
  const back = `/tasks?show=given${all ? '&scope=all' : ''}${status ? `&status=${status}` : ''}${person ? `&person=${person}` : ''}${team ? `&team=${team}` : ''}`;
  const live = rows.filter((r) => r.status !== 'done' && r.status !== 'cancelled');
  const candidates = mine?.rows ?? [];
  const who = (people ?? []).map((p) => [p.userId, p.name] as [string, string]);
  return (
    <>
      {everyone && <div className="row" style={{ marginBottom: 12 }}><Link className={`btn sm ${all ? '' : 'primary'}`} href="/tasks?show=given">Given by me</Link><Link className={`btn sm ${all ? 'primary' : ''}`} href="/tasks?show=given&scope=all">Everyone’s</Link></div>}
      <form className="row card" style={{ marginBottom: 16 }}>
        <input type="hidden" name="show" value="given" />{all && <input type="hidden" name="scope" value="all" />}
        <label>Given to<select name="person" defaultValue={person ?? ''}><option value="">Anyone</option>{who.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        {teams && teams.length > 0 && <label>Team<select name="team" defaultValue={team ?? ''}><option value="">Any team</option>{teams.filter((t) => t.status === 'active' || t.id === team).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
        <label>Status<select name="status" defaultValue={status ?? ''}><option value="">Open, and finished or cancelled in the last 30 days</option><option value="open">Open</option><option value="in_progress">In progress</option><option value="overdue">Overdue</option><option value="done">Completed</option><option value="cancelled">Cancelled</option></select></label>
        <button className="btn">Filter</button>{(status || person || team) && <Link className="btn" href={`/tasks?show=given${all ? '&scope=all' : ''}`}>Clear</Link>}
      </form>
      <Tiles items={[{ label: 'Open', value: live.length }, { label: 'In progress', value: rows.filter((r) => r.status === 'in_progress').length }, { label: 'Overdue', value: rows.filter((r) => r.status === 'overdue').length, tone: rows.some((r) => r.status === 'overdue') ? 'bad' : 'ok' }, { label: 'Done in the last 30 days', value: rows.filter((r) => r.status === 'done').length, tone: 'ok' }]} />
      <Card wide desc={all ? 'Every task given to anyone in the company. A cancelled task stays here with its reason.' : 'Tasks you gave to other people. They see each one in their My tasks and are told about it; you are told when it is done. A cancelled task stays here with its reason.'}>
        <Table rows={rows} cols={[
          { h: 'Task', c: (r) => <div className="stack"><strong>{r.title}</strong>{r.notes && <span className="muted">{r.notes}</span>}{r.candidateId && <Link href={`/recruitment/candidates/${r.candidateId}`}>Open the candidate</Link>}{r.employeeId && <Link href={`/employees/${r.employeeId}`}>About {r.employeeName ?? 'an employee'}</Link>}{r.bonusAmount && <span className="muted">Bonus on completion: {inr(r.bonusAmount)}</span>}{r.attachmentName && <a href={`/dl/task/${r.id}`}>File: {r.attachmentName}</a>}</div> },
          { h: 'Given to', c: (r) => r.assigneeName },
          ...(all ? [{ h: 'Given by', c: (r: AssignedTaskView) => r.assignedByName }] : []),
          { h: 'Due', c: (r) => (r.dueAt ? <span style={r.status === 'overdue' ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>{fmtDateTime(r.dueAt)}</span> : <span className="muted">No date</span>) },
          { h: 'Status', c: (r) => <div className="stack"><Pill tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Pill>{r.status === 'done' && r.completedAt && <span className="muted">{fmtDateTime(r.completedAt)}</span>}{r.completionNote && <span className="muted">Note: {r.completionNote}</span>}{r.cancelReason && <span className="muted">Reason: {r.cancelReason}</span>}</div> },
          { h: 'Priority', c: (r) => (r.priority === 'normal' ? <span className="muted">Normal</span> : <Pill tone={r.priority === 'high' ? 'warn' : undefined}>{humanize(r.priority)}</Pill>) },
          { h: 'Given', c: (r) => fmtDateTime(r.assignedAt) },
          { h: '', c: (r) => r.status !== 'done' && r.status !== 'cancelled' && (
            <div className="row">
              <Details summary="Edit or reassign">
                <ActionForm method="PATCH" path={`/tasks/assigned/${r.id}`} back={back} ok="Task updated" button="Save" fields={[
                  { name: 's:userId', label: 'Given to', kind: 'select', required: true, value: r.userId, options: who.some(([id]) => id === r.userId) ? who : [[r.userId, r.assigneeName], ...who], hint: 'Choosing someone else moves the task to them. Both people are told.' },
                  { name: 's:title', label: 'What needs doing', required: true, maxLength: 200, value: r.title },
                  { name: 't:dueAt', label: 'Due', kind: 'datetime-local', value: localValue(r.dueAt), hint: 'India time.' },
                  { name: 's:priority', label: 'Priority', kind: 'select', required: true, value: r.priority, options: TASK_PRIORITIES.map((p) => [p, humanize(p)]) },
                  { name: 'z:notes', label: 'Description', kind: 'textarea', maxLength: 2000, value: r.notes ?? '' },
                ]} />
              </Details>
              <Details summary="Cancel">
                <ActionForm path={`/tasks/assigned/${r.id}/cancel`} back={back} ok="Task cancelled" button="Cancel task" tone="danger" fields={[{ name: 's:reason', label: 'Why is it cancelled?', required: true, maxLength: 300, hint: `${r.assigneeName} is told, and the task stays on record.` }]} />
              </Details>
            </div>
          ) },
        ]} empty={<Empty icon="listCheck" title={all ? 'Nobody has given a task yet' : 'You have not given any tasks'}>Give one below. It appears in that person’s My tasks.</Empty>} />
      </Card>
      <Card title="Give a task" desc="The person is told straight away and sees it in their My tasks. They can start it and mark it done but cannot delete it.">
        {who.length === 0 ? <Empty icon="users" title="Nobody you can give a task to">Your role does not reach anyone yet. A company administrator decides who can give tasks to whom.</Empty> : (
          <ActionForm path="/tasks/assigned" back={back} ok="Task given" button="Give task" fields={[
            { name: 's:userId', label: 'Give to', kind: 'select', required: true, options: who, hint: 'Only the people your role lets you give tasks to are listed.' },
            { name: 's:title', label: 'What needs doing', required: true, maxLength: 200 },
            { name: 't:dueAt', label: 'Due', kind: 'datetime-local', hint: 'Optional. India time.' },
            { name: 's:priority', label: 'Priority', kind: 'select', required: true, value: 'normal', options: TASK_PRIORITIES.map((p) => [p, humanize(p)]) },
            ...(candidates.length ? [{ name: 's:candidateId', label: 'About a candidate', kind: 'select' as const, options: candidates.map((c) => [c.id, `${c.firstName} ${c.lastName ?? ''} (${c.candidateCode})`] as [string, string]), hint: 'Optional: the person can open the candidate from the task.' }] : []),
            ...(staff.length ? [{ name: 's:employeeId', label: 'About an employee', kind: 'select' as const, options: staff, hint: 'Optional: links the task to that employee’s record.' }] : []),
            ...(bonus ? [{ name: 's:bonusAmount', label: 'Bonus on completion (₹)', placeholder: '500.00', hint: 'Optional. When the person finishes the task with a note, a bonus of this amount is recorded for them as pending. It is still approved and paid by a person.' }] : []),
            { name: 's:notes', label: 'Description', kind: 'textarea', maxLength: 2000 },
          ]} />
        )}
      </Card>
      <Rules back={back} />
    </>
  );
}
