import Link from 'next/link';
import { JD_ACTIVITY, JOB_STATUSES, type CandidateView, type ClientView, type JobView, type RecruiterView } from '@convoy/contracts';
import { can, load, loadOr404, loadPaged, type PageProps } from '@/lib/data';
import { ActionForm, Card, Details, Empty, KV, Page, Pill, Table, fmtDate, fmtDateTime, humanize, inr } from '@/components/ui';
import { CALL_LABEL, CALL_TONE } from '@/lib/call-labels';

export const metadata = { title: 'Job description' };
const ACTIVITY_LABEL = { active: 'Active', on_hold: 'On hold', inactive: 'Inactive' } as const;
const STATUS_LABEL: Record<string, string> = { open: 'Active: recruiting', on_hold: 'On hold: paused for now', filled: 'Inactive: every opening filled', closed: 'Inactive: closed' };
const months = (m: number | null) => (m === null ? '—' : m < 12 ? `${m} months` : `${Math.floor(m / 12)} yr${m >= 24 ? 's' : ''}${m % 12 ? ` ${m % 12} mo` : ''}`);

export default async function JobPage({ params, searchParams }: PageProps<{ id: string }>) {
  const { id } = await params; const sp = await searchParams;
  const j = await loadOr404<JobView>(`/job-requirements/${id}`);
  const [clients, recruiters, manage, cands] = await Promise.all([
    load<ClientView[]>('/clients'), load<RecruiterView[]>('/recruiters'), can('recruitment.manage'), loadPaged<CandidateView>('/candidates', { jobRequirementId: id, limit: '100' }),
  ]);
  const client = clients?.find((c) => c.id === j.clientId);
  const activity = JD_ACTIVITY[j.status as keyof typeof JD_ACTIVITY];
  const back = `/recruitment/jobs/${id}`;
  return (
    <Page title={j.title} sub={`${j.code}${client ? ` · ${client.name}` : ''}${j.location ? ` · ${j.location}` : ''}`} sp={sp} back={{ href: '/recruitment?tab=jds', label: 'Job descriptions' }}
      actions={<Pill tone={activity === 'active' ? 'ok' : activity === 'on_hold' ? 'warn' : undefined}>{ACTIVITY_LABEL[activity]}</Pill>}>
      <Card title="At a glance">
        <KV items={[
          ['Client', client?.name ?? 'In-house'], ['Location', j.location ?? '—'], ['Openings', `${j.filled} of ${j.openings} filled`],
          ['Experience', j.experienceMinMonths === null && j.experienceMaxMonths === null ? '—' : `${months(j.experienceMinMonths)} to ${months(j.experienceMaxMonths)}`],
          ['Salary', j.salaryMin || j.salaryMax ? `${j.salaryMin ? inr(j.salaryMin) : '—'} to ${j.salaryMax ? inr(j.salaryMax) : '—'} a ${j.salaryPeriod ?? 'year'}` : '—'], ['Budget (in words)', j.budget ?? '—'], ['Qualification', j.qualification ?? '—'], ['Status', STATUS_LABEL[j.status] ?? humanize(j.status)], ['Owner', recruiters?.find((r) => r.userId === j.ownerUserId)?.name ?? '—'], ['Opened', fmtDate(j.openedAt)], ...(j.closedAt ? [['Closed', fmtDate(j.closedAt)] as [string, string]] : []),
        ]} />
      </Card>
      <Card title="Key skills">
        {j.skills.length > 0 ? <div className="chips skills">{j.skills.map((s) => <Pill key={s} tag>{s}</Pill>)}</div> : <p className="muted" style={{ margin: 0 }}>No skills listed yet.</p>}
      </Card>
      <Card title="Job description" wide>
        {j.description ? <p className="jd-body">{j.description}</p> : <Empty icon="edit" title="No description yet">{manage ? 'Add one with “Edit job description” below.' : 'Ask your recruitment lead to add one.'}</Empty>}
      </Card>
      <Card title={`Candidates (${cands?.rows.length ?? 0})`} wide action={<Link className="btn sm" href={`/recruitment?tab=calling&job=${id}&scope=all`}>Open on the calling sheet</Link>}>
        <Table rows={cands?.rows ?? []} cols={[
          { h: 'Candidate', c: (c) => <div className="stack"><Link href={`/recruitment/candidates/${c.id}`}>{`${c.firstName} ${c.lastName ?? ''}`.trim()}</Link><span className="muted">{c.candidateCode}</span></div> },
          { h: 'Stage', c: (c) => <Pill>{humanize(c.stage)}</Pill> }, { h: 'Call', c: (c) => <Pill tone={CALL_TONE[c.callStatus]}>{CALL_LABEL[c.callStatus]}</Pill> },
          { h: 'Recruiter', c: (c) => recruiters?.find((r) => r.userId === c.recruiterUserId)?.name ?? '—' }, { h: 'Updated', c: (c) => fmtDateTime(c.updatedAt) },
        ]} empty={<Empty icon="users" title="No candidates yet">Add candidates on the calling sheet and choose this job description.</Empty>} />
      </Card>
      {manage && (
        <>
          <Card title="Status" desc="Active job descriptions are the ones recruiters work on. A job becomes filled by itself when every opening has a joined candidate.">
            <ActionForm method="PATCH" path={`/job-requirements/${id}`} back={back} ok="Status changed" button="Change status" fields={[
              { name: 's:status', label: 'Status', kind: 'select', required: true, value: j.status, options: JOB_STATUSES.map((s) => [s, STATUS_LABEL[s] ?? humanize(s)]) },
            ]} />
          </Card>
          <Details summary="Edit job description">
            <ActionForm method="PATCH" path={`/job-requirements/${id}`} back={back} ok="Job description saved" button="Save" fields={[
              { name: 's:title', label: 'Job title', value: j.title, required: true }, { name: 'z:location', label: 'Location', value: j.location ?? '' },
              { name: 'n:openings', label: 'Openings', kind: 'number', value: j.openings, min: Math.max(1, j.filled), required: true },
              { name: 'n:experienceMinMonths', label: 'Minimum experience (months)', kind: 'number', value: j.experienceMinMonths, min: 0 },
              { name: 'n:experienceMaxMonths', label: 'Maximum experience (months)', kind: 'number', value: j.experienceMaxMonths, min: 0 },
              { name: 'z:salaryMin', label: 'Salary from (₹)', value: j.salaryMin ?? '' }, { name: 'z:salaryMax', label: 'Salary up to (₹)', value: j.salaryMax ?? '' },
              { name: 's:salaryPeriod', label: 'Salary is per', kind: 'select', value: j.salaryPeriod ?? 'year', options: [['year', 'Year'], ['month', 'Month']] },
              { name: 'z:budget', label: 'Budget (in words)', value: j.budget ?? '' }, { name: 'z:qualification', label: 'Qualification', value: j.qualification ?? '', placeholder: 'For example: B.Tech or MCA' }, { name: 'l:skills', label: 'Key skills', value: j.skills.join(', '), hint: 'Separate with commas.' },
              { name: 'z:description', label: 'Job description', kind: 'textarea', value: j.description ?? '' },
            ]} />
          </Details>
        </>
      )}
    </Page>
  );
}
