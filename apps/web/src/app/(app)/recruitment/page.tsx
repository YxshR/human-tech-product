import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  CALL_STATUSES, CANDIDATE_STAGES, CLIENT_STATUSES, CUSTOM_VALUE_TYPES, EARNING_KINDS, INTERVIEW_OUTCOMES, JD_ACTIVITY, VIEW_ENTITIES,
  type CandidateView, type ClientView, type CustomFieldView, type EarningView, type InterviewView, type JobView, type PerformanceView,
  type PlacementView, type RecruiterView, type ViewView,
} from '@convoy/contracts';
import { can, load, loadPaged, options, today, type PageProps, type Sp } from '@/lib/data';
import { ActionForm, Callout, Card, Details, Empty, NoAccess, Page, Pager, Pill, Table, Tabs, Tiles, fmtDate, fmtDateTime, fmtMonth, humanize, inr } from '@/components/ui';
import { CallStatusSelect } from '@/components/call-status';
import { CALL_LABEL, CALL_TONE } from '@/lib/call-labels';
import { Icon } from '@/components/icons';
import { interviewFields } from './interview-fields';

export const metadata = { title: 'Workspace' };

const ACTIVITY_LABEL = { active: 'Active', on_hold: 'On hold', inactive: 'Inactive' } as const;
const STAGE_TONE: Partial<Record<string, 'ok' | 'warn' | 'bad' | 'info'>> = { joined: 'ok', selected_offer: 'ok', interview: 'info', submitted_to_client: 'info', on_hold: 'warn', rejected: 'bad', withdrawn: 'bad' };
const years = (m: number | null) => (m === null ? '—' : m < 12 ? `${m} mo` : `${Math.floor(m / 12)}y${m % 12 ? ` ${m % 12}m` : ''}`);
const fullName = (c: { firstName: string; lastName: string | null }) => `${c.firstName} ${c.lastName ?? ''}`.trim();
/** A query-string value that may have been sent more than once (checkbox lists). */
const many = (sp: Sp, key: string): string[] => { const v = (sp as Record<string, unknown>)[key]; return Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.split(',') : []; };

export default async function Workspace({ searchParams }: PageProps) {
  const sp = await searchParams;
  const [manage, perf, perfManage] = await Promise.all([can('recruitment.manage'), can('recruiter.read_performance', 'recruiter.manage_performance'), can('recruiter.manage_performance')]);
  const tabs: Array<[string, string]> = [
    ['jds', 'Job descriptions'], ['calling', 'Daily calling'], ['pipeline', 'My candidates'], ['interviews', 'Interviews'], ['placements', 'Placements'], ['earnings', 'Earnings'],
    ...(manage ? [['clients', 'Clients'] as [string, string]] : []), ...(perf ? [['team', 'Team'] as [string, string]] : []),
  ];
  const legacy: Record<string, string> = { candidates: 'calling', jobs: 'jds' };
  const want = legacy[sp.tab ?? ''] ?? sp.tab;
  const tab = tabs.some(([k]) => k === want) ? want! : 'calling';
  return (
    <Page title="Workspace" sub="Everything you recruit with: the jobs you are hiring for, the candidates you call, your pipeline, interviews and the people you have placed." sp={sp}>
      <Tabs base="/recruitment" current={tab} items={tabs} />
      {tab === 'jds' && <Jds sp={sp} manage={manage} />}
      {tab === 'calling' && <Calling sp={sp} />}
      {tab === 'pipeline' && <Pipeline sp={sp} />}
      {tab === 'interviews' && <Interviews sp={sp} />}
      {tab === 'placements' && <Placements sp={sp} />}
      {tab === 'earnings' && <Earnings perf={perf} manage={perfManage} />}
      {tab === 'clients' && <Clients back="/recruitment?tab=clients" />}
      {tab === 'team' && <Team sp={sp} manage={perfManage} />}
    </Page>
  );
}

// ---- job descriptions ---------------------------------------------------------------------------------------------------
async function Jds({ sp, manage }: { sp: Sp; manage: boolean }) {
  const rows = await load<JobView[]>('/job-requirements');
  if (rows === null) return <NoAccess what="job descriptions" />;
  const clients = (await load<ClientView[]>('/clients')) ?? [];
  const show = sp.show === 'on_hold' || sp.show === 'inactive' || sp.show === 'all' ? sp.show : 'active';
  const shown = rows.filter((j) => show === 'all' || JD_ACTIVITY[j.status as keyof typeof JD_ACTIVITY] === show);
  const count = (k: string) => rows.filter((j) => JD_ACTIVITY[j.status as keyof typeof JD_ACTIVITY] === k).length;
  const back = `/recruitment?tab=jds&show=${show}`;
  return (
    <>
      <nav className="period-tabs" aria-label="Which job descriptions">
        {(['active', 'on_hold', 'inactive', 'all'] as const).map((k) => (
          <Link key={k} href={`/recruitment?tab=jds&show=${k}`} aria-current={k === show ? 'page' : undefined}>{k === 'all' ? `All (${rows.length})` : `${ACTIVITY_LABEL[k]} (${count(k)})`}</Link>
        ))}
      </nav>
      <Card wide>
        <Table rows={shown} cols={[
          { h: 'Job description', c: (j) => <div className="stack"><Link href={`/recruitment/jobs/${j.id}`}>{j.title}</Link><span className="muted">{j.code}{j.clientId ? ` · ${clients.find((c) => c.id === j.clientId)?.name ?? ''}` : ''}</span></div> },
          { h: 'Location', c: (j) => j.location ?? '—' },
          { h: 'Experience', c: (j) => (j.experienceMinMonths === null && j.experienceMaxMonths === null ? '—' : `${years(j.experienceMinMonths)} – ${years(j.experienceMaxMonths)}`) },
          { h: 'Filled', right: true, c: (j) => `${j.filled} of ${j.openings}` },
          { h: 'Candidates', right: true, c: (j) => <Link href={`/recruitment?tab=calling&job=${j.id}&scope=all`}>{j.activeCandidates}</Link> },
          { h: 'Status', c: (j) => { const k = JD_ACTIVITY[j.status as keyof typeof JD_ACTIVITY]; return <Pill tone={k === 'active' ? 'ok' : k === 'on_hold' ? 'warn' : undefined}>{ACTIVITY_LABEL[k]}{k === 'inactive' ? ` (${humanize(j.status)})` : ''}</Pill>; } },
          { h: 'Opened', c: (j) => fmtDate(j.openedAt) },
        ]} empty={<Empty icon="briefcase" title={show === 'active' ? 'No active job descriptions' : 'Nothing here'}>{manage ? 'Add a job description below.' : 'Job descriptions are added by your recruitment lead.'}</Empty>} />
      </Card>
      {manage && (
        <Card title="Add a job description" desc="Active job descriptions are the ones recruiters can attach candidates to. Experience is in months: 24 means 2 years.">
          <ActionForm path="/job-requirements" back={back} then="/recruitment/jobs/{id}" ok="Job description added" button="Add job description" fields={[
            { name: 's:code', label: 'Code', required: true, hint: 'Short and unique, such as JAVA-DEV-01' }, { name: 's:title', label: 'Job title', required: true },
            { name: 'z:clientId', label: 'Client', kind: 'select', options: options(clients.filter((c) => c.status === 'active'), (c) => c.id, (c) => c.name), hint: 'Leave empty for a job in your own company.' },
            { name: 's:location', label: 'Location' }, { name: 'n:openings', label: 'Openings', kind: 'number', value: 1, min: 1, required: true },
            { name: 'n:experienceMinMonths', label: 'Minimum experience (months)', kind: 'number', min: 0 }, { name: 'n:experienceMaxMonths', label: 'Maximum experience (months)', kind: 'number', min: 0 },
            { name: 's:budget', label: 'Budget', placeholder: 'For example: 8–12 LPA' }, { name: 'l:skills', label: 'Key skills', placeholder: 'Java, Spring, SQL', hint: 'Separate with commas.' },
            { name: 's:description', label: 'Job description', kind: 'textarea', hint: 'Responsibilities, requirements and anything a candidate should know.' },
          ]} />
        </Card>
      )}
    </>
  );
}

// ---- daily calling (the candidate database) -----------------------------------------------------------------------------
const DEFAULT_COLUMNS = ['phone', 'role', 'experience', 'noticePeriod', 'callStatus', 'lastCalledAt', 'stage'];
const COLUMN_LABEL: Record<string, string> = {
  candidateCode: 'Code', name: 'Name', email: 'Email', phone: 'Phone', stage: 'Stage', source: 'Source', role: 'Role', recruiter: 'Recruiter', callStatus: 'Call status',
  lastCalledAt: 'Last called', city: 'City', experience: 'Experience', noticePeriod: 'Notice period', client: 'Client', job: 'Job description', followUp: 'Next follow-up', updatedAt: 'Last updated',
};

async function Calling({ sp }: { sp: Sp }) {
  const scope = sp.scope === 'all' ? 'all' : 'mine';
  const callStatus = CALL_STATUSES.find((s) => s === sp.call);
  const stage = CANDIDATE_STAGES.find((s) => s === sp.stage);
  const due = sp.due === '1';
  const [fields, views, jobs, clients, recruiters, create, importer] = await Promise.all([
    load<CustomFieldView[]>('/custom-fields', { entityType: 'candidate' }), load<ViewView[]>('/views', { entityType: 'candidates' }),
    load<JobView[]>('/job-requirements'), load<ClientView[]>('/clients'), load<RecruiterView[]>('/recruiters'), can('candidate.create'), can('import.create'),
  ]);
  const custom = (fields ?? []).filter((f) => f.active);
  const addColumn = await can('custom_field.manage');
  const saved = (views ?? []).find((v) => v.mine && v.name === 'Calling sheet');
  const allowed = [...VIEW_ENTITIES.candidates!.columns.filter((c) => c !== 'name'), ...custom.map((f) => `cf:${f.internalKey}`)];
  const picked = many(sp, 'col').filter((c) => allowed.includes(c));
  const columns = picked.length ? picked : (saved?.config.columns ?? DEFAULT_COLUMNS).filter((c) => allowed.includes(c));
  const job = sp.job && /^[0-9a-f-]{36}$/.test(sp.job) ? sp.job : undefined;
  const query = { tab: 'calling', q: sp.q, call: callStatus, stage, scope, due: due ? '1' : undefined, job, col: picked.length ? picked.join(',') : undefined };
  const res = await loadPaged<CandidateView>('/candidates', {
    q: sp.q, callStatus, stage, mine: scope === 'mine' ? 'true' : undefined, followUpDue: due ? 'true' : undefined, jobRequirementId: job,
    withCustom: columns.some((c) => c.startsWith('cf:')) ? 'true' : undefined, cursor: sp.cursor, limit: '25',
  });
  if (res === null) return <NoAccess what="candidates" />;
  const back = `/recruitment?${new URLSearchParams(Object.entries({ ...query, cursor: sp.cursor }).filter(([, v]) => v) as Array<[string, string]>).toString()}`;
  const jobName = (id: string | null) => (id ? jobs?.find((j) => j.id === id)?.title ?? '—' : '—');
  const cell = (c: CandidateView, key: string): ReactNode => {
    if (key.startsWith('cf:')) { const v = c.custom?.[key.slice(3)]; return v === undefined || v === null || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v); }
    switch (key) {
      case 'candidateCode': return c.candidateCode;
      case 'email': return c.email ?? '—';
      case 'phone': return c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : '—';
      case 'stage': return <Pill tone={STAGE_TONE[c.stage]}>{humanize(c.stage)}</Pill>;
      case 'source': return c.source ?? '—';
      case 'role': return c.roleTitle ?? '—';
      case 'recruiter': return recruiters?.find((r) => r.userId === c.recruiterUserId)?.name ?? '—';
      case 'callStatus': return <CallStatusSelect candidateId={c.id} value={c.callStatus} back={back} label={c.firstName} />;
      case 'lastCalledAt': return c.lastCalledAt ? fmtDateTime(c.lastCalledAt) : <span className="muted">Never</span>;
      case 'city': return c.city ?? '—';
      case 'experience': return years(c.totalExperienceMonths);
      case 'noticePeriod': return c.noticePeriodDays === null ? '—' : `${c.noticePeriodDays} days`;
      case 'client': return clients?.find((x) => x.id === c.clientId)?.name ?? '—';
      case 'job': return jobName(c.jobRequirementId);
      case 'followUp': return c.nextFollowUpAt ? fmtDateTime(c.nextFollowUpAt) : '—';
      case 'updatedAt': return fmtDateTime(c.updatedAt);
      default: return '—';
    }
  };
  const colLabel = (k: string) => (k.startsWith('cf:') ? custom.find((f) => `cf:${f.internalKey}` === k)?.label ?? k : COLUMN_LABEL[k] ?? humanize(k));
  return (
    <>
      <form className="row card" role="search" style={{ marginBottom: 16 }}>
        <input type="hidden" name="tab" value="calling" />{picked.length > 0 && <input type="hidden" name="col" value={picked.join(',')} />}{job && <input type="hidden" name="job" value={job} />}
        <label>Search<input name="q" defaultValue={sp.q} placeholder="Name, phone, email, code or role" /></label>
        <label>Call status<select name="call" defaultValue={callStatus ?? ''}><option value="">Any</option>{CALL_STATUSES.map((s) => <option key={s} value={s}>{CALL_LABEL[s]}</option>)}</select></label>
        <label>Stage<select name="stage" defaultValue={stage ?? ''}><option value="">Any</option>{CANDIDATE_STAGES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</select></label>
        <label>Whose<select name="scope" defaultValue={scope}><option value="mine">My candidates</option><option value="all">Everyone&apos;s</option></select></label>
        <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" name="due" value="1" defaultChecked={due} /><span>Follow-up due</span></label>
        <button className="btn">Filter</button>
      </form>
      {job && <Callout tone="plain" title={`Showing candidates for: ${jobName(job)}`}><p><Link href="/recruitment?tab=calling">Show all candidates</Link></p></Callout>}
      <Card wide title="Calling sheet" desc="Pick how each call went in the Call status column: it saves straight away and is logged on the candidate. Interested candidates move into My candidates."
        action={<Details summary="Choose columns"><ColumnPicker allowed={allowed} columns={columns} label={colLabel} query={query} saved={saved} addColumn={addColumn} /></Details>}>
        <Table rows={res.rows} cols={[
          { h: 'Name', c: (c) => <div className="stack"><Link href={`/recruitment/candidates/${c.id}`}>{fullName(c)}</Link><span className="muted">{c.candidateCode}</span></div> },
          ...columns.map((k) => ({ h: colLabel(k), c: (c: CandidateView) => cell(c, k) })),
        ]} empty={<Empty icon="phone" title="No candidates match">{scope === 'mine' ? 'Candidates you add, or that are assigned to you, appear here. Switch “Whose” to Everyone’s to see the whole database.' : 'Try a different search or filter.'}</Empty>} />
      </Card>
      <Pager base="/recruitment" query={query} nextCursor={res.next} started={!!sp.cursor} />
      {create && (
        <Card title="Add a candidate" desc="Phone or e-mail is required. You become their recruiter unless you choose someone else later."
          action={importer ? <Link className="btn sm" href="/imports"><Icon name="upload" size={14} />Import a CSV</Link> : undefined}>
          <ActionForm path="/candidates" back={back} ok="Candidate added to your calling sheet" button="Add candidate" fields={[
            { name: 's:firstName', label: 'First name', required: true }, { name: 's:lastName', label: 'Last name' }, { name: 's:phone', label: 'Phone', kind: 'tel' }, { name: 's:email', label: 'Email', kind: 'email' },
            { name: 's:city', label: 'City' }, { name: 's:source', label: 'Source', placeholder: 'Naukri, LinkedIn, referral…' }, { name: 's:roleTitle', label: 'Current role' },
            { name: 'z:jobRequirementId', label: 'For job description', kind: 'select', value: job, options: (jobs ?? []).filter((j) => j.status === 'open').map((j) => [j.id, `${j.title} (${j.code})`]) },
            { name: 'n:totalExperienceMonths', label: 'Total experience (months)', kind: 'number', min: 0 }, { name: 'n:noticePeriodDays', label: 'Notice period (days)', kind: 'number', min: 0 },
          ]} />
        </Card>
      )}
    </>
  );
}

function ColumnPicker({ allowed, columns, label, query, saved, addColumn }: { allowed: string[]; columns: string[]; label: (k: string) => string; query: Record<string, string | undefined>; saved?: ViewView; addColumn: boolean }) {
  return (
    <div className="columns-picker" style={{ minWidth: 280 }}>
      <form>
        {Object.entries(query).filter(([k, v]) => v && k !== 'col').map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <div className="checks">{allowed.map((k) => <label key={k}><input type="checkbox" name="col" value={k} defaultChecked={columns.includes(k)} />{label(k)}</label>)}</div>
        <div className="row" style={{ marginTop: 10 }}><button className="btn sm">Show these columns</button></div>
      </form>
      <div style={{ marginTop: 10 }}>
        {saved
          ? <ActionForm inline method="PATCH" path={`/views/${saved.id}`} back="/recruitment?tab=calling" ok="Columns saved as your default" button="Save as my default" values={{ 'l:config.columns': columns.join(',') }} />
          : <ActionForm inline path="/views" back="/recruitment?tab=calling" ok="Columns saved as your default" button="Save as my default" values={{ 's:entityType': 'candidates', 's:name': 'Calling sheet', 'l:config.columns': columns.join(',') }} />}
        {addColumn ? (
          <Details summary="Add a new column">
            <ActionForm path="/custom-fields" back="/recruitment?tab=calling" ok="Column added. Tick it under Choose columns to show it." button="Add column" values={{ 's:entityType': 'candidate' }} fields={[
              { name: 's:label', label: 'Column name', required: true, placeholder: 'e.g. Notice period' },
              { name: 's:internalKey', label: 'Internal key', required: true, hint: 'Lowercase letters, digits and _ only, e.g. notice_period. Cannot be changed later.' },
              { name: 's:valueType', label: 'Kind of answer', kind: 'select', required: true, options: CUSTOM_VALUE_TYPES.map((t) => [t, humanize(t)]) },
              { name: 'l:options', label: 'Choices', kind: 'textarea', hint: 'Only for single select and multi select. One choice per line.' },
            ]} />
            <p className="hint">Fill it in on each candidate under Custom fields.</p>
          </Details>
        ) : <p className="hint">Need another column? Your company admin can add one in Settings, and it appears in this list.</p>}
      </div>
    </div>
  );
}

// ---- my candidates (pipeline) -------------------------------------------------------------------------------------------
async function Pipeline({ sp }: { sp: Sp }) {
  const stage = CANDIDATE_STAGES.find((s) => s === sp.stage);
  const res = await loadPaged<CandidateView>('/candidates', { mine: 'true', pipeline: 'true', limit: '100' });
  if (res === null) return <NoAccess what="candidates" />;
  const jobs = (await load<JobView[]>('/job-requirements')) ?? [];
  const order = ['screening', 'submitted_to_client', 'interview', 'selected_offer', 'on_hold'] as const;
  const counts = (s: string) => res.rows.filter((c) => c.stage === s).length;
  const fresh = res.rows.filter((c) => c.callStatus === 'interested' && ['lead_new', 'contacted'].includes(c.stage));
  const rows = stage ? res.rows.filter((c) => c.stage === stage) : res.rows;
  return (
    <>
      <Tiles items={[{ label: 'New interested', value: fresh.length, tone: fresh.length ? 'warn' : undefined }, ...order.map((s) => ({ label: humanize(s), value: counts(s) }))]} />
      {fresh.length > 0 && <Callout tone="info" title={`${fresh.length} interested from calling`}><p>They said yes on the phone. Open each one and move them to Screening when you start working on them.</p></Callout>}
      <nav className="period-tabs" aria-label="Stage">
        <Link href="/recruitment?tab=pipeline" aria-current={!stage ? 'page' : undefined}>All ({res.rows.length})</Link>
        {order.map((s) => <Link key={s} href={`/recruitment?tab=pipeline&stage=${s}`} aria-current={stage === s ? 'page' : undefined}>{humanize(s)} ({counts(s)})</Link>)}
      </nav>
      <Card wide desc="Your candidates who are interested or already moving through the hiring steps. Open one to move them to the next stage, schedule an interview or add a follow-up.">
        <Table rows={rows} cols={[
          { h: 'Candidate', c: (c) => <div className="stack"><Link href={`/recruitment/candidates/${c.id}`}>{fullName(c)}</Link><span className="muted">{c.phone ?? c.email ?? c.candidateCode}</span></div> },
          { h: 'For', c: (c) => jobs.find((j) => j.id === c.jobRequirementId)?.title ?? c.roleTitle ?? '—' },
          { h: 'Stage', c: (c) => <Pill tone={STAGE_TONE[c.stage]}>{humanize(c.stage)}</Pill> },
          { h: 'Call', c: (c) => <Pill tone={CALL_TONE[c.callStatus]}>{CALL_LABEL[c.callStatus]}</Pill> },
          { h: 'Next follow-up', c: (c) => (c.nextFollowUpAt ? fmtDateTime(c.nextFollowUpAt) : '—') },
          { h: '', c: (c) => <Link className="btn sm" href={`/recruitment/candidates/${c.id}`}>Open</Link> },
        ]} empty={<Empty icon="users" title="Your pipeline is empty">Mark candidates as Interested on the calling sheet and they appear here.</Empty>} />
      </Card>
      {res.next && <p className="muted">Showing your 100 most recently updated candidates.</p>}
    </>
  );
}

// ---- interviews ---------------------------------------------------------------------------------------------------------
async function Interviews({ sp }: { sp: Sp }) {
  const when = sp.when === 'past' ? 'past' : 'upcoming';
  const scope = sp.scope === 'all' ? 'all' : 'mine';
  const now = Date.now();
  const range = when === 'upcoming' ? { from: new Date(now - 2 * 3_600_000).toISOString(), to: new Date(now + 60 * 86_400_000).toISOString() } : { from: new Date(now - 90 * 86_400_000).toISOString(), to: new Date(now).toISOString() };
  const rows = await load<InterviewView[]>('/interviews', { ...range, mine: scope === 'mine' ? 'true' : undefined });
  if (rows === null) return <NoAccess what="interviews" />;
  const update = await can('candidate.update');
  const mine = update ? ((await loadPaged<CandidateView>('/candidates', { mine: 'true', pipeline: 'true', limit: '100' }))?.rows ?? []) : [];
  const back = `/recruitment?tab=interviews&when=${when}&scope=${scope}`;
  const list = when === 'past' ? [...rows].reverse() : rows;
  return (
    <>
      <nav className="period-tabs" aria-label="Which interviews">
        <Link href={`/recruitment?tab=interviews&when=upcoming&scope=${scope}`} aria-current={when === 'upcoming' ? 'page' : undefined}>Upcoming</Link>
        <Link href={`/recruitment?tab=interviews&when=past&scope=${scope}`} aria-current={when === 'past' ? 'page' : undefined}>Past 90 days</Link>
        <Link href={`/recruitment?tab=interviews&when=${when}&scope=${scope === 'mine' ? 'all' : 'mine'}`}>{scope === 'mine' ? 'Show everyone’s' : 'Show only mine'}</Link>
      </nav>
      <Card wide desc="Times are India time. After an interview, record how it went: the result stays on the candidate's record.">
        <Table rows={list} cols={[
          { h: 'When', c: (i) => <div className="stack"><strong>{fmtDateTime(i.scheduledAt)}</strong><span className="muted">{i.durationMinutes} min</span></div> },
          { h: 'Candidate', c: (i) => <div className="stack"><Link href={`/recruitment/candidates/${i.candidateId}`}>{i.candidateName}</Link><span className="muted">{i.roundName}</span></div> },
          { h: 'For', c: (i) => [i.jobTitle, i.clientName].filter(Boolean).join(' · ') || '—' },
          { h: 'Where', c: (i) => <div className="stack"><span>{humanize(i.mode)}</span>{i.location && (/^https?:\/\//.test(i.location) ? <a href={i.location} target="_blank" rel="noreferrer noopener">Join link</a> : <span className="muted">{i.location}</span>)}</div> },
          { h: 'Interviewer', c: (i) => i.interviewer ?? '—' },
          { h: 'Status', c: (i) => <Pill tone={i.status === 'completed' ? (i.outcome === 'rejected' ? 'bad' : 'ok') : i.status === 'scheduled' ? 'info' : 'warn'}>{i.outcome ? humanize(i.outcome) : humanize(i.status)}</Pill> },
          { h: '', c: (i) => update && i.status === 'scheduled' && (
            <Details summary="Record result">
              <ActionForm method="PATCH" path={`/interviews/${i.id}`} back={back} ok="Interview updated" button="Save" fields={[
                { name: 's:status', label: 'What happened', kind: 'select', required: true, value: 'completed', options: [['completed', 'It took place'], ['no_show', 'Candidate did not turn up'], ['cancelled', 'Cancelled']] },
                { name: 'z:outcome', label: 'Result', kind: 'select', options: INTERVIEW_OUTCOMES.map((o) => [o, humanize(o)]), hint: 'Only when it took place.' },
                { name: 's:feedback', label: 'Feedback', kind: 'textarea' },
              ]} />
            </Details>
          ) },
        ]} empty={<Empty icon="calendar" title={when === 'upcoming' ? 'No interviews coming up' : 'No interviews in the last 90 days'}>{update ? 'Schedule one below, or from a candidate’s page.' : ''}</Empty>} />
      </Card>
      {update && (
        <Card title="Schedule an interview" desc="The candidate moves to the Interview stage if they were earlier in the pipeline. Their recruiter is told if it is not you.">
          {mine.length === 0 ? <Empty icon="users" title="No candidates in your pipeline">Mark a candidate as Interested first, or schedule from their page.</Empty> : (
            <ActionForm path="/interviews" back={back} ok="Interview scheduled" button="Schedule" fields={interviewFields(mine)} />
          )}
        </Card>
      )}
    </>
  );
}

// ---- placements ---------------------------------------------------------------------------------------------------------
async function Placements({ sp }: { sp: Sp }) {
  const scope = sp.scope === 'all' ? 'all' : 'mine';
  const rows = await load<PlacementView[]>('/placements', { mine: scope === 'mine' ? 'true' : undefined });
  if (rows === null) return <NoAccess what="placements" />;
  const recruiters = scope === 'all' ? ((await load<RecruiterView[]>('/recruiters')) ?? []) : [];
  const thisMonth = today().slice(0, 7);
  return (
    <>
      <Tiles items={[{ label: 'Placed this month', value: rows.filter((p) => p.joinedOn.startsWith(thisMonth)).length, tone: 'ok' }, { label: 'Placed in total', value: rows.length }]} />
      <nav className="period-tabs" aria-label="Whose placements">
        <Link href="/recruitment?tab=placements" aria-current={scope === 'mine' ? 'page' : undefined}>My placements</Link>
        <Link href="/recruitment?tab=placements&scope=all" aria-current={scope === 'all' ? 'page' : undefined}>Everyone&apos;s</Link>
      </nav>
      <Card wide desc="Candidates who joined. A placement counts towards the recruiter's closures in the month they joined.">
        <Table rows={rows} cols={[
          { h: 'Joined', c: (p) => fmtDate(p.joinedOn) },
          { h: 'Candidate', c: (p) => <div className="stack"><Link href={`/recruitment/candidates/${p.candidateId}`}>{p.candidateName}</Link><span className="muted">{p.candidateCode}</span></div> },
          { h: 'Role', c: (p) => p.jobTitle ?? p.roleTitle ?? '—' },
          { h: 'Client', c: (p) => p.clientName ?? <span className="muted">In-house</span> },
          ...(scope === 'all' ? [{ h: 'Recruiter', c: (p: PlacementView) => recruiters.find((r) => r.userId === p.recruiterUserId)?.name ?? '—' }] : []),
          { h: '', c: (p) => p.convertedEmployeeId && <Link className="btn sm" href={`/employees/${p.convertedEmployeeId}`}>Employee record</Link> },
        ]} empty={<Empty icon="check" title="No placements yet">When a candidate you recruit joins, they appear here.</Empty>} />
      </Card>
    </>
  );
}

// ---- earnings -----------------------------------------------------------------------------------------------------------
async function Earnings({ perf, manage }: { perf: boolean; manage: boolean }) {
  const rows = await load<EarningView[]>('/recruiter-earnings');
  if (rows === null) return <NoAccess what="earnings" />;
  const recruiters = perf ? ((await load<RecruiterView[]>('/recruiters')) ?? []) : [];
  const back = '/recruitment?tab=earnings';
  const total = (k: string) => rows.filter((r) => r.kind === k && r.status === 'active').reduce((n, r) => n + Math.round(Number(r.amount) * 100), 0) / 100;
  return (
    <>
      {!perf && <Tiles items={EARNING_KINDS.map((k) => ({ label: `${humanize(k)}s, all time`, value: inr(total(k).toFixed(2)) }))} />}
      <Card wide desc={perf ? 'Incentives, bonuses and rewards recorded for recruiters. A mistake is voided with a reason, never deleted.' : 'Incentives, bonuses and rewards your company has recorded for you.'}>
        <Table rows={rows} cols={[
          { h: 'Date', c: (r) => fmtDate(r.earnedOn) },
          ...(perf ? [{ h: 'Recruiter', c: (r: EarningView) => recruiters.find((x) => x.userId === r.userId)?.name ?? '—' }] : []),
          { h: 'Kind', c: (r) => <Pill tag>{humanize(r.kind)}</Pill> },
          { h: 'For', c: (r) => <div className="stack"><strong>{r.title}</strong>{r.note && <span className="muted">{r.note}</span>}</div> },
          { h: 'Amount', right: true, c: (r) => (r.status === 'void' ? <s className="muted">{inr(r.amount)}</s> : <strong>{inr(r.amount)}</strong>) },
          { h: 'Status', c: (r) => (r.status === 'void' ? <Pill tone="bad">Void: {r.voidReason}</Pill> : <Pill tone="ok">Recorded</Pill>) },
          { h: '', c: (r) => manage && r.status === 'active' && (
            <Details summary="Void">
              <ActionForm path={`/recruiter-earnings/${r.id}/void`} back={back} ok="Entry voided" button="Void entry" tone="danger" fields={[{ name: 's:reason', label: 'Why', required: true }]} />
            </Details>
          ) },
        ]} empty={<Empty icon="gift" title="Nothing recorded yet">{perf ? 'Record an incentive, bonus or reward below.' : 'When your company records an incentive, bonus or reward for you, it appears here.'}</Empty>} />
      </Card>
      {manage && (
        <Card title="Record an incentive, bonus or reward" desc="The recruiter is told and sees it on their dashboard. This does not pay anything: pay it through payroll or however your company pays.">
          <ActionForm path="/recruiter-earnings" back={back} ok="Recorded" button="Record" fields={[
            { name: 's:userId', label: 'Recruiter', kind: 'select', required: true, options: recruiters.map((r) => [r.userId, r.name]) },
            { name: 's:kind', label: 'Kind', kind: 'select', required: true, options: EARNING_KINDS.map((k) => [k, humanize(k)]) },
            { name: 's:amount', label: 'Amount (₹)', required: true, placeholder: '5000.00' }, { name: 'd:earnedOn', label: 'Earned on', kind: 'date', required: true, value: today() },
            { name: 's:title', label: 'What it is for', required: true, placeholder: 'For example: 5 closures in March' }, { name: 's:note', label: 'Note', kind: 'textarea' },
          ]} />
        </Card>
      )}
    </>
  );
}

// ---- team (for leads and administrators) --------------------------------------------------------------------------------
async function Team({ sp, manage }: { sp: Sp; manage: boolean }) {
  const recruiters = await load<RecruiterView[]>('/recruiters');
  if (recruiters === null) return <NoAccess what="the team view" />;
  const month = sp.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : today().slice(0, 7);
  const perf = await Promise.all(recruiters.map(async (r) => ({ r, p: await load<PerformanceView>('/recruiter-performance', { period: 'month', userId: r.userId, on: `${month}-01` }) })));
  return (
    <>
      <form className="row card" style={{ marginBottom: 16 }}>
        <input type="hidden" name="tab" value="team" />
        <label>Month<input type="month" name="month" defaultValue={month} /></label>
        <button className="btn">Show</button>
      </form>
      <Card wide title={`Recruiters · ${fmtMonth(month)}`} desc="Closures count candidates who joined in the month. Pending counts are as of today.">
        <Table rows={perf} cols={[
          { h: 'Recruiter', c: ({ r }) => <div className="stack"><strong>{r.name}</strong><span className="muted">{r.email}</span></div> },
          { h: 'Closures', right: true, c: ({ p }) => <strong>{p?.closures ?? '—'}</strong> },
          { h: 'Target', right: true, c: ({ p }) => p?.target ?? '—' },
          { h: 'Achieved', right: true, c: ({ p }) => (p?.achievementPercent === null || p === null ? '—' : <Pill tone={p.achievementPercent >= 100 ? 'ok' : p.achievementPercent >= 50 ? undefined : 'warn'}>{p.achievementPercent}%</Pill>) },
          { h: 'Pending closures', right: true, c: ({ p }) => p?.pendingClosures ?? '—' },
          { h: 'Pending selection', right: true, c: ({ p }) => p?.pendingSelection ?? '—' },
          { h: 'Incentives', right: true, c: ({ p }) => (p ? inr(p.earnings.incentive) : '—') },
        ]} empty={<Empty icon="users" title="No recruiters yet">Give people the Recruiter role under Users &amp; roles.</Empty>} />
      </Card>
      {manage && recruiters.length > 0 && (
        <Card title="Set a monthly target" desc="Targets are per month. Quarter, half-year and year targets are the sum of their months. Setting a month again replaces it.">
          <ActionForm method="PUT" path="/recruiter-targets" back={`/recruitment?tab=team&month=${month}`} ok="Target saved" button="Save target" fields={[
            { name: 's:userId', label: 'Recruiter', kind: 'select', required: true, options: recruiters.map((r) => [r.userId, r.name]) },
            { name: 's:month', label: 'Month', kind: 'month', required: true, value: month }, { name: 'n:targetClosures', label: 'Target closures', kind: 'number', min: 0, required: true },
          ]} />
        </Card>
      )}
    </>
  );
}

// ---- clients ------------------------------------------------------------------------------------------------------------
async function Clients({ back }: { back: string }) {
  const rows = await load<ClientView[]>('/clients');
  const manage = await can('recruitment.manage');
  if (rows === null) return <NoAccess what="this section" />;
  const c = (r: ClientView, k: string) => String((r.contact as Record<string, unknown>)[k] ?? '—');
  return (
    <>
      <Card wide desc="Companies you recruit for. Each job description can belong to a client.">
        <Table rows={rows} cols={[
          { h: 'Code', c: (r) => r.code }, { h: 'Name', c: (r) => r.name }, { h: 'Contact', c: (r) => `${c(r, 'name')} · ${c(r, 'email')}` }, { h: 'Status', c: (r) => <Pill tone={r.status === 'active' ? 'ok' : undefined}>{r.status}</Pill> },
          { h: '', c: (r) => manage && (
            <ActionForm inline method="PATCH" path={`/clients/${r.id}`} back={back} ok="Client updated" button="Set" fields={[{ name: 's:status', label: 'Status', kind: 'select', required: true, value: r.status, options: CLIENT_STATUSES.map((s) => [s, humanize(s)]) }]} />
          ) },
        ]} empty={<Empty icon="building" title="No clients yet">Add the companies you recruit for below.</Empty>} />
      </Card>
      {manage && (
        <Card title="Add a client">
          <ActionForm path="/clients" back={back} ok="Client added" button="Add client" fields={[
            { name: 's:code', label: 'Code', required: true }, { name: 's:name', label: 'Name', required: true },
            { name: 's:contact.name', label: 'Contact person' }, { name: 's:contact.email', label: 'Contact email', kind: 'email' }, { name: 's:contact.phone', label: 'Contact phone', kind: 'tel' },
          ]} />
        </Card>
      )}
    </>
  );
}

