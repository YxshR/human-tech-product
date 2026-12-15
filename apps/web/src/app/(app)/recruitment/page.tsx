import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  CALL_STATUSES,
  CANDIDATE_STAGES,
  CLIENT_STATUSES,
  CUSTOM_VALUE_TYPES,
  EARNING_KINDS,
  INCENTIVE_APPLIES_TO,
  INTERVIEW_OUTCOMES,
  JD_ACTIVITY,
  VIEW_ENTITIES,
  INTERVIEW_MODES,
  type CandidateFieldView,
  type CandidateSuggestions,
  type CandidateView,
  type ClientView,
  type CustomFieldView,
  type EarningStatus,
  type EarningView,
  type IncentiveRules,
  type InterviewView,
  type JobView,
  type PerformanceView,
  type PlacementView,
  type RecruiterReport,
  type RecruiterView,
  type ViewView,
  RULE_STATUSES,
  type IncentivePreview,
  type RewardRuleView,
  type RuleStatus,
  CANDIDATE_BUCKETS,
  type CandidateBucket,
  type CandidateSummary,
  type ExportRequestView,
} from '@convoy/contracts';
import { can, load, loadPaged, options, today, type PageProps, type Sp } from '@/lib/data';
import {
  ActionButton,
  ActionForm,
  Callout,
  Card,
  Details,
  Empty,
  NoAccess,
  Page,
  Pill,
  Table,
  Tabs,
  Tiles,
  fmtDate,
  fmtDateTime,
  fmtMonth,
  humanize,
  inr,
} from '@/components/ui';
import { CallStatusSelect } from '@/components/call-status';
import {
  AutoSelect,
  BulkBar,
  ColumnsButton,
  LiveForm,
  LiveSearch,
  RowCheck,
  RowMenu,
  SelectAll,
} from '@/components/candidates-table';
import { CALL_LABEL, CALL_TONE } from '@/lib/call-labels';
import { Icon } from '@/components/icons';
import { interviewFields } from './interview-fields';

export const metadata = { title: 'Workspace' };

const ACTIVITY_LABEL = { active: 'Active', on_hold: 'On hold', inactive: 'Inactive' } as const;
const STAGE_TONE: Partial<Record<string, 'ok' | 'warn' | 'bad' | 'info'>> = {
  joined: 'ok',
  selected_offer: 'ok',
  interview: 'info',
  submitted_to_client: 'info',
  on_hold: 'warn',
  rejected: 'bad',
  withdrawn: 'bad',
};
const years = (m: number | null) =>
  m === null ? '—' : m < 12 ? `${m} mo` : `${Math.floor(m / 12)}y${m % 12 ? ` ${m % 12}m` : ''}`;
const fullName = (c: { firstName: string; lastName: string | null }) =>
  `${c.firstName} ${c.lastName ?? ''}`.trim();
/** A query-string value that may have been sent more than once (checkbox lists). */
const many = (sp: Sp, key: string): string[] => {
  const v = (sp as Record<string, unknown>)[key];
  return Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.split(',') : [];
};

export default async function Workspace({ searchParams }: PageProps) {
  const sp = await searchParams;
  const [manage, perf, perfManage, recruits] = await Promise.all([
    can('recruitment.manage'),
    can('recruiter.read_performance', 'recruiter.manage_performance'),
    can('recruiter.manage_performance'),
    can('candidate.create'),
  ]);
  const tabs: Array<[string, string]> = [
    ['jds', 'Job descriptions'],
    ['calling', 'Daily calling'],
    // My candidates lists only the person's own candidates, so it is empty for someone who only looks at candidates.
    ...(recruits ? [['pipeline', 'My candidates'] as [string, string]] : []),
    ['interviews', 'Interviews'],
    ['placements', recruits ? 'My placements' : 'Placements'],
    ['earnings', 'Earnings'],
    ...(manage ? [['clients', 'Clients'] as [string, string]] : []),
    ...(perf ? [['team', 'Team'] as [string, string]] : []),
  ];
  const legacy: Record<string, string> = { candidates: 'calling', jobs: 'jds' };
  const want = legacy[sp.tab ?? ''] ?? sp.tab;
  const tab = tabs.some(([k]) => k === want) ? want! : 'calling';
  return (
    <Page
      title={tab === 'calling' ? 'Candidates' : 'Workspace'}
      sub={
        tab === 'calling'
          ? 'Manage all candidate data, track status and move through the recruitment pipeline.'
          : 'Everything you recruit with: the jobs you are hiring for, the candidates you call, your pipeline, interviews and the people you have placed.'
      }
      sp={sp}
    >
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
  const show =
    sp.show === 'on_hold' || sp.show === 'inactive' || sp.show === 'all' ? sp.show : 'active';
  const q = (sp.q ?? '').trim().toLowerCase();
  const clientOf = (j: JobView) => clients.find((c) => c.id === j.clientId)?.name ?? '';
  const clientId = sp.client && clients.some((c) => c.id === sp.client) ? sp.client : undefined;
  const shown = rows.filter(
    (j) =>
      (show === 'all' || JD_ACTIVITY[j.status as keyof typeof JD_ACTIVITY] === show) &&
      (!clientId || j.clientId === clientId) &&
      (!q ||
        [j.title, j.code, j.location ?? '', j.qualification ?? '', clientOf(j), ...j.skills].some(
          (v) => v.toLowerCase().includes(q),
        )),
  );
  const count = (k: string) =>
    rows.filter((j) => JD_ACTIVITY[j.status as keyof typeof JD_ACTIVITY] === k).length;
  const back = `/recruitment?tab=jds&show=${show}`;
  return (
    <>
      <nav className="period-tabs" aria-label="Which job descriptions">
        {(['active', 'on_hold', 'inactive', 'all'] as const).map((k) => (
          <Link
            key={k}
            href={`/recruitment?tab=jds&show=${k}`}
            aria-current={k === show ? 'page' : undefined}
          >
            {k === 'all' ? `All (${rows.length})` : `${ACTIVITY_LABEL[k]} (${count(k)})`}
          </Link>
        ))}
      </nav>
      <form className="row card" role="search" style={{ marginBottom: 16 }}>
        <input type="hidden" name="tab" value="jds" />
        <input type="hidden" name="show" value={show} />
        <label>
          Search
          <input
            name="q"
            defaultValue={sp.q}
            placeholder="Title, code, skill, location or client"
          />
        </label>
        <label>
          Client
          <select name="client" defaultValue={clientId ?? ''}>
            <option value="">Any</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn">Search</button>
        {(q || clientId) && (
          <Link className="btn" href={`/recruitment?tab=jds&show=${show}`}>
            Clear
          </Link>
        )}
      </form>
      <Card wide>
        <Table
          sticky
          rows={shown}
          cols={[
            {
              h: 'Job description',
              c: (j) => (
                <div className="stack">
                  <Link href={`/recruitment/jobs/${j.id}`}>{j.title}</Link>
                  <span className="muted">
                    {j.code}
                    {j.clientId ? ` · ${clientOf(j)}` : ''}
                  </span>
                </div>
              ),
            },
            {
              h: 'Key skills',
              c: (j) =>
                j.skills.length ? (
                  <span className="muted">
                    {j.skills.slice(0, 4).join(', ')}
                    {j.skills.length > 4 ? ` +${j.skills.length - 4}` : ''}
                  </span>
                ) : (
                  '—'
                ),
            },
            { h: 'Location', c: (j) => j.location ?? '—' },
            {
              h: 'Experience',
              c: (j) =>
                j.experienceMinMonths === null && j.experienceMaxMonths === null
                  ? '—'
                  : `${years(j.experienceMinMonths)} – ${years(j.experienceMaxMonths)}`,
            },
            { h: 'Filled', right: true, c: (j) => `${j.filled} of ${j.openings}` },
            {
              h: 'Candidates',
              right: true,
              c: (j) => (
                <Link href={`/recruitment?tab=calling&job=${j.id}&scope=all`}>
                  {j.activeCandidates}
                </Link>
              ),
            },
            {
              h: 'Status',
              c: (j) => {
                const k = JD_ACTIVITY[j.status as keyof typeof JD_ACTIVITY];
                return (
                  <Pill tone={k === 'active' ? 'ok' : k === 'on_hold' ? 'warn' : undefined}>
                    {ACTIVITY_LABEL[k]}
                    {k === 'inactive' ? ` (${humanize(j.status)})` : ''}
                  </Pill>
                );
              },
            },
            { h: 'Opened', c: (j) => fmtDate(j.openedAt) },
          ]}
          empty={
            <Empty
              icon="briefcase"
              title={
                q || clientId
                  ? 'No job descriptions match'
                  : show === 'active'
                    ? 'No active job descriptions'
                    : 'Nothing here'
              }
            >
              {q || clientId
                ? 'Try a different search.'
                : manage
                  ? 'Add a job description below.'
                  : 'Job descriptions are added by your recruitment lead.'}
            </Empty>
          }
        />
      </Card>
      {manage && (
        <Card
          title="Add a job description"
          desc="Active job descriptions are the ones recruiters can attach candidates to. Experience is in months: 24 means 2 years."
        >
          <ActionForm
            path="/job-requirements"
            back={back}
            then="/recruitment/jobs/{id}"
            ok="Job description added"
            button="Add job description"
            fields={[
              {
                name: 's:code',
                label: 'Code',
                required: true,
                hint: 'Short and unique, such as JAVA-DEV-01',
              },
              { name: 's:title', label: 'Job title', required: true },
              {
                name: 'z:clientId',
                label: 'Client',
                kind: 'select',
                options: options(
                  clients.filter((c) => c.status === 'active'),
                  (c) => c.id,
                  (c) => c.name,
                ),
                hint: 'Leave empty for a job in your own company.',
              },
              { name: 's:location', label: 'Location' },
              {
                name: 'n:openings',
                label: 'Openings',
                kind: 'number',
                value: 1,
                min: 1,
                required: true,
              },
              {
                name: 'n:experienceMinMonths',
                label: 'Minimum experience (months)',
                kind: 'number',
                min: 0,
              },
              {
                name: 'n:experienceMaxMonths',
                label: 'Maximum experience (months)',
                kind: 'number',
                min: 0,
              },
              { name: 's:salaryMin', label: 'Salary from (₹)', placeholder: '800000' },
              { name: 's:salaryMax', label: 'Salary up to (₹)', placeholder: '1200000' },
              {
                name: 's:salaryPeriod',
                label: 'Salary is per',
                kind: 'select',
                options: [
                  ['year', 'Year'],
                  ['month', 'Month'],
                ],
                hint: 'Fill these to sort and compare jobs by salary. Only needed when a salary is given.',
              },
              {
                name: 's:budget',
                label: 'Budget (in words)',
                placeholder: 'For example: 8–12 LPA',
              },
              {
                name: 's:qualification',
                label: 'Qualification',
                placeholder: 'For example: B.Tech or MCA',
              },
              {
                name: 'l:skills',
                label: 'Key skills',
                placeholder: 'Java, Spring, SQL',
                hint: 'Separate with commas.',
              },
              {
                name: 's:description',
                label: 'Job description',
                kind: 'textarea',
                hint: 'Responsibilities, requirements and anything a candidate should know.',
              },
            ]}
          />
        </Card>
      )}
    </>
  );
}

// ---- daily calling (the candidate database) -----------------------------------------------------------------------------
const DEFAULT_COLUMNS = [
  'addedAt',
  'phone',
  'city',
  'languages',
  'role',
  'experience',
  'currentCtc',
  'expectedCtc',
  'noticePeriod',
  'callStatus',
  'recruiter',
  'remarks',
];
/** The four groups of the candidates screen (the API counts and filters by the same rule). */
const BUCKET_LABEL: Record<CandidateBucket, string> = {
  interested: 'Interested',
  in_process: 'In process',
  selected: 'Selected',
  closed: 'Closed',
};
const BUCKET_TONE: Record<CandidateBucket, 'ok' | 'info' | 'bad'> = {
  interested: 'ok',
  in_process: 'info',
  selected: 'ok',
  closed: 'bad',
};
/** A candidate who has moved past the calls stands where their stage says; before that the call status speaks. */
const stageBucket = (c: CandidateView): CandidateBucket | null =>
  c.stage === 'selected_offer' || c.stage === 'joined'
    ? 'selected'
    : c.stage === 'rejected' || c.stage === 'withdrawn'
      ? 'closed'
      : c.stage === 'lead_new' || c.stage === 'contacted'
        ? null
        : 'in_process';
/** Experience bands of the filter, in months. */
const EXPERIENCE: Array<[string, string]> = [
  ['0-12', 'Up to 1 year'],
  ['12-36', '1 to 3 years'],
  ['36-60', '3 to 5 years'],
  ['60-120', '5 to 10 years'],
  ['120-720', 'More than 10 years'],
];
const RANGES: Array<[string, string]> = [
  ['today', 'Today'],
  ['7d', 'Last 7 days'],
  ['30d', 'Last 30 days'],
  ['month', 'This month'],
];
const PAGE_SIZES = ['25', '50', '100'];
const COLUMN_LABEL: Record<string, string> = {
  addedAt: 'Date',
  remarks: 'Remarks',
  languages: 'Languages',
  candidateCode: 'Code',
  name: 'Name',
  email: 'Email',
  phone: 'Phone',
  stage: 'Stage',
  source: 'Source',
  role: 'Role',
  recruiter: 'Recruiter',
  callStatus: 'Call status',
  lastCalledAt: 'Last called',
  city: 'City',
  experience: 'Experience',
  noticePeriod: 'Notice period',
  client: 'Client',
  job: 'Job description',
  followUp: 'Next follow-up',
  updatedAt: 'Last updated',
};

/** Which field of the calling sheet a column shows, so a renamed or hidden field renames or hides its column too. */
const COLUMN_FIELD: Record<string, string> = {
  phone: 'phone',
  email: 'email',
  role: 'roleTitle',
  city: 'city',
  experience: 'totalExperienceMonths',
  noticePeriod: 'noticePeriodDays',
  client: 'clientId',
  job: 'jobRequirementId',
  source: 'source',
  callStatus: 'callStatus',
  followUp: 'nextFollowUpAt',
  skills: 'skills',
  languages: 'languages',
  qualification: 'qualification',
  currentCtc: 'currentCtc',
  expectedCtc: 'expectedCtc',
};
/** The other way round: the column that shows a field of the calling sheet. A custom field's column has the field's own key. */
const FIELD_COLUMN: Record<string, string> = Object.fromEntries(
  Object.entries(COLUMN_FIELD).map(([column, key]) => [key, column]),
);
const isDate = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isId = (v: string | undefined): v is string => !!v && /^[0-9a-f-]{36}$/.test(v);

async function Calling({ sp }: { sp: Sp }) {
  // The recruiter and the date added are the company's to share, role by role (Access → candidate permissions).
  const [recruiterOk, dateOk] = await Promise.all([
    can('candidate.read_recruiter'),
    can('candidate.read_added_date'),
  ]);
  // "Whose": mine, everyone's, or (with permission) one recruiter's, by their id.
  const recruiterId = recruiterOk && isId(sp.scope) ? sp.scope : undefined;
  // Someone who only looks at candidates (HR) has none of their own, so they start on everyone's.
  const scope =
    recruiterId ??
    (sp.scope === 'all'
      ? 'all'
      : sp.scope === 'mine' || (await can('candidate.create'))
        ? 'mine'
        : 'all');
  const bucket = CANDIDATE_BUCKETS.find((b) => b === sp.bucket);
  const exp = EXPERIENCE.find(([k]) => k === sp.exp)?.[0];
  const city = sp.city?.trim().slice(0, 80) || undefined;
  const role = sp.role?.trim().slice(0, 120) || undefined;
  const per = PAGE_SIZES.find((n) => n === sp.per) ?? '25';
  const archivedView = sp.archived === '1';
  const pageNo = /^[1-9]\d{0,4}$/.test(sp.page ?? '') ? Number(sp.page) : 1;
  const range = dateOk ? RANGES.find(([k]) => k === sp.range)?.[0] : undefined;
  const callStatus = CALL_STATUSES.find((s) => s === sp.call);
  const stage = CANDIDATE_STAGES.find((s) => s === sp.stage);
  // "due" is the older address for "due or overdue": keep old links working.
  const follow =
    sp.follow === 'today' || sp.follow === 'overdue' || sp.follow === 'due'
      ? sp.follow
      : sp.due === '1'
        ? 'due'
        : undefined;
  // A quick range ("last 7 days") is turned into dates here; dates typed by hand win over it.
  const day = today();
  const back0 = (n: number) =>
    new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const preset0 =
    range === 'today'
      ? day
      : range === '7d'
        ? back0(6)
        : range === '30d'
          ? back0(29)
          : range === 'month'
            ? `${day.slice(0, 7)}-01`
            : undefined;
  const typed = dateOk && (isDate(sp.from) || isDate(sp.to));
  const from = dateOk && isDate(sp.from) ? sp.from : typed ? undefined : preset0;
  const to = dateOk && isDate(sp.to) ? sp.to : typed ? undefined : preset0 ? day : undefined;
  const [
    fields,
    views,
    jobs,
    clients,
    recruiters,
    create,
    importer,
    sheetRaw,
    suggest,
    salary,
    activity,
  ] = await Promise.all([
    load<CustomFieldView[]>('/custom-fields', { entityType: 'candidate' }),
    load<ViewView[]>('/views', { entityType: 'candidates' }),
    load<JobView[]>('/job-requirements'),
    load<ClientView[]>('/clients'),
    load<RecruiterView[]>('/recruiters'),
    can('candidate.create'),
    can('import.create'),
    load<CandidateFieldView[]>('/candidate-fields'),
    load<CandidateSuggestions>('/candidates/suggestions'),
    can('candidate.read_salary'),
    load<RecruiterReport>('/recruiter-report', { period: 'month' }),
  ]);
  const custom = (fields ?? []).filter((f) => f.active);
  const sheet = sheetRaw ?? [];
  const field = new Map(sheet.map((f) => [f.key, f]));
  const shownField = (key: string | undefined) => !key || (field.get(key)?.visible ?? true);
  const addColumn = await can('custom_field.manage');
  const saved = (views ?? []).find((v) => v.mine && v.name === 'Calling sheet');
  // A saved filter is a view that remembers a search instead of columns. Dates are left out: "today" changes every day.
  const savedFilters = (views ?? []).filter(
    (v) => v.mine && v.config.filters && Object.keys(v.config.filters).length > 0,
  );
  const filterHref = (f: Record<string, string | number | boolean>) =>
    `/recruitment?${new URLSearchParams(
      Object.entries({
        tab: 'calling',
        q: f.q,
        call: f.callStatus,
        stage: f.stage,
        client: f.clientId,
        job: f.jobRequirementId,
        follow: f.followUp,
        cf: f.cfKey,
        cfv: f.cfValue,
        scope: f.mine === false ? 'all' : undefined,
      })
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString()}`;
  const allowed = [
    ...VIEW_ENTITIES.candidates!.columns.filter(
      (c) =>
        c !== 'name' &&
        shownField(COLUMN_FIELD[c]) &&
        (salary || (c !== 'currentCtc' && c !== 'expectedCtc')) &&
        (recruiterOk || c !== 'recruiter') &&
        (dateOk || c !== 'addedAt'),
    ),
    ...custom.filter((f) => shownField(`cf:${f.internalKey}`)).map((f) => `cf:${f.internalKey}`),
  ];
  const picked = many(sp, 'col').filter((c) => allowed.includes(c));
  // Whose columns: the ones just ticked, else this person's saved default, else the columns the company chose in Settings
  // (followed by when they were last called and the hiring stage, which are not fields anybody fills in).
  const preset = sheetRaw
    ? [
        'addedAt',
        ...sheet
          .filter((f) => f.inTable)
          .map((f) => (f.custom ? f.key : (FIELD_COLUMN[f.key] ?? ''))),
        'recruiter',
        'remarks',
      ]
    : DEFAULT_COLUMNS;
  const columns = picked.length
    ? picked
    : (saved?.config.columns ?? preset).filter((c) => allowed.includes(c));
  const job = isId(sp.job) ? sp.job : undefined;
  const client = isId(sp.client) ? sp.client : undefined;
  // A column the company added can be filtered on when an administrator ticked “can be filtered” for it.
  const filterable = custom.filter((f) => f.filterable);
  const cfKey = sp.cfv?.trim()
    ? filterable.find((f) => f.internalKey === sp.cf)?.internalKey
    : undefined;
  const cfValue = cfKey ? sp.cfv!.trim().slice(0, 100) : undefined;
  const query = {
    tab: 'calling',
    q: sp.q,
    archived: archivedView ? '1' : undefined,
    bucket,
    call: callStatus,
    stage,
    scope: scope === 'mine' ? undefined : scope,
    follow,
    job,
    client,
    range: typed ? undefined : range,
    from: typed ? from : undefined,
    to: typed ? to : undefined,
    exp,
    city,
    role,
    per: per === '25' ? undefined : per,
    page: pageNo > 1 ? String(pageNo) : undefined,
    cf: cfKey,
    cfv: cfValue,
    col: picked.length ? picked.join(',') : undefined,
  };
  const res = await loadPaged<CandidateView>('/candidates', {
    q: sp.q,
    archived: archivedView ? 'true' : undefined,
    callStatus,
    stage,
    bucket,
    city,
    role,
    expMin: exp?.split('-')[0],
    expMax: exp?.split('-')[1],
    recruiterUserId: recruiterId,
    withRemark: columns.includes('remarks') ? 'true' : undefined,
    mine: scope === 'mine' ? 'true' : undefined,
    followUpDue: follow === 'due' ? 'true' : undefined,
    followUp: follow === 'today' || follow === 'overdue' ? follow : undefined,
    jobRequirementId: job,
    clientId: client,
    calledFrom: from,
    calledTo: to,
    cfKey,
    cfValue,
    withCustom: columns.some((c) => c.startsWith('cf:')) ? 'true' : undefined,
    page: String(pageNo),
    limit: per,
  });
  if (res === null) return <NoAccess what="candidates" />;
  const [summary, reports, editable, deleteOk, purgeOk, asksToExport] = await Promise.all([
    load<CandidateSummary>('/candidates/summary', {
      mine: scope === 'mine' ? 'true' : undefined,
      recruiterUserId: recruiterId,
    }),
    load<Array<{ key: string; canExport: boolean; canRequestExport: boolean }>>('/reports'),
    can('candidate.update'),
    can('candidate.archive'),
    can('candidate.purge'),
    can('candidate.export_request'),
  ]);
  // Someone who may only ask to export: their latest open request decides what the button says.
  const exportAsk = asksToExport
    ? ((await load<ExportRequestView[]>('/export-requests'))?.find(
        (r) => r.reportKey === 'candidates' && (r.status === 'pending' || r.status === 'approved'),
      ) ?? null)
    : null;
  const back = `/recruitment?${new URLSearchParams(Object.entries({ ...query }).filter(([, v]) => v) as Array<[string, string]>).toString()}`;
  const jobName = (id: string | null) =>
    id ? (jobs?.find((j) => j.id === id)?.title ?? '—') : '—';
  const cell = (c: CandidateView, key: string): ReactNode => {
    if (key.startsWith('cf:')) {
      const v = c.custom?.[key.slice(3)];
      return v === undefined || v === null || v === ''
        ? '—'
        : Array.isArray(v)
          ? v.join(', ')
          : typeof v === 'boolean'
            ? v
              ? 'Yes'
              : 'No'
            : String(v);
    }
    switch (key) {
      case 'candidateCode':
        return c.candidateCode;
      case 'email':
        return c.email ?? '—';
      case 'phone':
        return c.phone ? <a href={`tel:${c.phone}`}>{c.phone.replace(/^\+91(?=\d{10}$)/, '')}</a> : '—';
      case 'stage':
        return <Pill tone={STAGE_TONE[c.stage]}>{humanize(c.stage)}</Pill>;
      case 'source':
        return c.source ?? '—';
      case 'role':
        return c.roleTitle ?? '—';
      case 'recruiter':
        return recruiters?.find((r) => r.userId === c.recruiterUserId)?.name ?? '—';
      case 'callStatus': {
        // Past the calls, the stage is the status; until then the recruiter picks how the call went, right here.
        const b = stageBucket(c);
        return b ? (
          <div className="stack">
            <span className={`status-pill ${BUCKET_TONE[b]}`}>{BUCKET_LABEL[b]}</span>
            <span className="muted small">{humanize(c.stage)}</span>
          </div>
        ) : editable ? (
          <CallStatusSelect
            candidateId={c.id}
            value={c.callStatus}
            back={back}
            label={c.firstName}
          />
        ) : (
          <Pill tone={CALL_TONE[c.callStatus]}>{CALL_LABEL[c.callStatus]}</Pill>
        ); // someone who only reads candidates (HR) sees the status, not a picker
      }
      case 'remarks':
        return c.remark ? (
          <span className="clip" title={c.remark}>
            {c.remark}
          </span>
        ) : (
          <span className="muted">—</span>
        );
      case 'lastCalledAt':
        return c.lastCalledAt ? fmtDateTime(c.lastCalledAt) : <span className="muted">Never</span>;
      case 'city':
        return c.city ?? '—';
      case 'experience':
        return years(c.totalExperienceMonths);
      case 'noticePeriod':
        return c.noticePeriodDays === null ? '—' : `${c.noticePeriodDays} days`;
      case 'client':
        return (
          clients?.find(
            (x) =>
              x.id === (c.clientId ?? jobs?.find((j) => j.id === c.jobRequirementId)?.clientId),
          )?.name ?? '—'
        );
      case 'job':
        return jobName(c.jobRequirementId);
      case 'followUp':
        return c.nextFollowUpAt ? (
          <span
            style={
              Date.parse(c.nextFollowUpAt) < Date.now()
                ? { color: 'var(--danger)', fontWeight: 600 }
                : undefined
            }
          >
            {fmtDateTime(c.nextFollowUpAt)}
          </span>
        ) : (
          '—'
        );
      case 'updatedAt':
        return fmtDateTime(c.updatedAt);
      case 'addedAt':
        return <span className="nowrap">{c.createdAt ? fmtDate(c.createdAt) : '—'}</span>;
      case 'skills':
        return c.skills.length ? c.skills.join(', ') : '—';
      case 'languages':
        return c.languages.length ? c.languages.join(', ') : '—';
      case 'qualification':
        return c.qualification ?? '—';
      case 'currentCtc':
        return c.currentCtc ? inr(c.currentCtc) : '—';
      case 'expectedCtc':
        return c.expectedCtc ? inr(c.expectedCtc) : '—';
      default:
        return '—';
    }
  };
  const colLabel = (k: string) =>
    k.startsWith('cf:')
      ? (custom.find((f) => `cf:${f.internalKey}` === k)?.label ?? k)
      : (field.get(COLUMN_FIELD[k] ?? '')?.label ?? COLUMN_LABEL[k] ?? humanize(k));
  const openJobs = (jobs ?? []).filter((j) => j.status === 'open');
  const activeClients = (clients ?? []).filter((c) => c.status === 'active');
  const filtered = !!(
    sp.q ||
    callStatus ||
    stage ||
    follow ||
    job ||
    client ||
    from ||
    to ||
    cfKey ||
    exp ||
    city ||
    role
  );
  const moreOpen = !!(typed || client || job || follow || stage || cfKey);
  const href = (over: Record<string, string | undefined>) =>
    `/recruitment?${new URLSearchParams(Object.entries({ ...query, page: undefined, ...over }).filter(([, v]) => v) as Array<[string, string]>).toString()}`;
  const hidden = (skip: string[]) =>
    Object.entries(query)
      .filter(([k, v]) => v && k !== 'page' && !skip.includes(k))
      .map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);
  const FILTER_KEYS = [
    'range',
    'from',
    'to',
    'exp',
    'city',
    'role',
    'scope',
    'call',
    'client',
    'job',
    'follow',
    'stage',
    'cf',
    'cfv',
  ];
  const tabCount = summary
    ? {
        all: summary.total,
        interested: summary.interested,
        in_process: summary.inProcess,
        selected: summary.selected,
        closed: summary.closed,
      }
    : null;
  const total = res.total ?? res.rows.length;
  const lastPage = Math.max(1, Math.ceil(total / Number(per)));
  const first = total === 0 ? 0 : (pageNo - 1) * Number(per) + 1;
  // 1 2 3 4 5 … 50: the first pages, the ones around where you are, and the last.
  const pages = [
    ...new Set(
      [1, 2, 3, 4, 5, pageNo - 1, pageNo, pageNo + 1, lastPage].filter(
        (n) => n >= 1 && n <= lastPage,
      ),
    ),
  ].sort((x, y) => x - y);
  const bulk = (await can('candidate.update')) && (recruiters ?? []).length > 0;
  const whose =
    scope === 'mine'
      ? 'your'
      : recruiterId
        ? `${recruiters?.find((r) => r.userId === recruiterId)?.name ?? 'this recruiter'}’s`
        : 'all';
  return (
    <>
      <div className="cand-head">
        <div className="cand-title">
          <p>
            Everyone on {whose === 'all' ? 'the company’s' : whose} calling sheet: where each one
            stands and what was said last.
          </p>
        </div>
        <LiveSearch
          value={sp.q ?? ''}
          fixed={Object.fromEntries(
            Object.entries(query).filter(([k, v]) => v && k !== 'q' && k !== 'page') as Array<
              [string, string]
            >,
          )}
          placeholder="Search by name, phone, email, skill or role…"
        />
        {create && (
          <a className="btn primary" href="#add-candidate">
            <Icon name="plus" size={16} />
            Add candidate
          </a>
        )}
        {reports?.some((r) => r.key === 'candidates' && r.canExport) && (
          <Link className="btn" href="/reports?key=candidates">
            <Icon name="download" size={16} />
            Export
          </Link>
        )}
        {reports?.some((r) => r.key === 'candidates' && r.canRequestExport) &&
          (exportAsk?.status === 'approved' ? (
            <a className="btn primary" href={`/dl/export-request/${exportAsk.id}`}>
              <Icon name="download" size={16} />
              Download approved export
            </a>
          ) : exportAsk?.status === 'pending' ? (
            <Link className="btn" href="/export-requests" title="Someone above you has been asked">
              <Icon name="clock" size={16} />
              Waiting for confirmation
            </Link>
          ) : (
            <ActionButton
              path="/export-requests"
              back={back}
              ok="Request sent. You will be told when someone decides."
              button="Ask to export"
              values={{ 's:reportKey': 'candidates' }}
            />
          ))}
      </div>
      {summary && (
        <div className="cand-stats">
          {(
            [
              ['Total candidates', summary.total, 'user', '', href({ bucket: undefined })],
              [
                'Added this month',
                summary.thisMonth,
                'calendar',
                '',
                href({
                  bucket: undefined,
                  range: dateOk ? 'month' : undefined,
                  from: undefined,
                  to: undefined,
                }),
              ],
              ['Interested', summary.interested, 'users', 'ok', href({ bucket: 'interested' })],
              ['In process', summary.inProcess, 'layers', 'info', href({ bucket: 'in_process' })],
              ['Selected', summary.selected, 'check', 'ok', href({ bucket: 'selected' })],
              ['Closed', summary.closed, 'x', 'bad', href({ bucket: 'closed' })],
            ] as Array<
              [
                string,
                number,
                'user' | 'calendar' | 'users' | 'layers' | 'check' | 'x',
                string,
                string,
              ]
            >
          ).map(([label, n, icon, tone, to2]) => (
            <Link key={label} className="cand-stat" href={to2}>
              <span className={`stat-ico ${tone}`}>
                <Icon name={icon} size={20} />
              </span>
              <span>
                <span className="cand-stat-label">{label}</span>
                <b>{n.toLocaleString('en-IN')}</b>
              </span>
            </Link>
          ))}
        </div>
      )}
      {activity && (
        <p className="cand-today">
          <b>Today</b>
          <span>
            {activity.today.calls} {activity.today.calls === 1 ? 'call' : 'calls'} logged
          </span>
          <span>{activity.today.interested} interested</span>
          <Link href="/recruitment?tab=calling&follow=today">
            {activity.today.followUpsToday} follow-ups due
          </Link>
          <Link
            className={activity.today.followUpsOverdue ? 'bad' : undefined}
            href="/recruitment?tab=calling&follow=overdue"
          >
            {activity.today.followUpsOverdue} overdue
          </Link>
        </p>
      )}
      <nav className="cand-tabs" aria-label="Which candidates">
        <Link href={href({ bucket: undefined })} aria-current={!bucket ? 'page' : undefined}>
          All candidates{tabCount ? ` (${tabCount.all.toLocaleString('en-IN')})` : ''}
        </Link>
        {CANDIDATE_BUCKETS.map((b) => (
          <Link key={b} href={href({ bucket: b })} aria-current={bucket === b ? 'page' : undefined}>
            {BUCKET_LABEL[b]}
            {tabCount ? ` (${tabCount[b].toLocaleString('en-IN')})` : ''}
          </Link>
        ))}
        {purgeOk && (
          <Link
            href={href({ archived: archivedView ? undefined : '1', bucket: undefined })}
            aria-current={archivedView ? 'page' : undefined}
          >
            Archived
          </Link>
        )}
      </nav>
      {archivedView && purgeOk && (
        <div
          className="cand-archive-bar row"
          style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }}
        >
          <span className="muted">
            Deleted candidates wait here. Restore one, or delete it for good. Only you can see this
            list.
          </span>
          <ActionButton
            path="/candidates/erase-archive"
            back={back}
            ok="The archive was cleared"
            button="Delete everything in the archive"
            tone="danger"
            values={{ 'b:confirm': 'true' }}
            confirm="Delete every archived candidate for good? This cannot be undone. Anyone who joined as an employee, or has earnings or a privacy request on record, stays archived."
          />
        </div>
      )}
      <LiveForm
        className="cand-filters"
        key={FILTER_KEYS.map((k) => (query as Record<string, string | undefined>)[k] ?? '').join(
          '|',
        )}
      >
        {hidden(FILTER_KEYS)}
        {dateOk && (
          <label className="fsel">
            <Icon name="calendar" size={16} />
            <select name="range" defaultValue={typed ? '' : (range ?? '')} aria-label="Date range">
              <option value="">Date range</option>
              {RANGES.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="fsel">
          <Icon name="briefcase" size={16} />
          <select name="exp" defaultValue={exp ?? ''} aria-label="Experience">
            <option value="">Experience</option>
            {EXPERIENCE.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="fsel">
          <Icon name="pin" size={16} />
          <select name="city" defaultValue={city ?? ''} aria-label={colLabel('city')}>
            <option value="">Location</option>
            {[...new Set([...(summary?.cities ?? []), ...(city ? [city] : [])])].map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label className="fsel">
          <Icon name="layers" size={16} />
          <select name="role" defaultValue={role ?? ''} aria-label={colLabel('role')}>
            <option value="">Profile</option>
            {[...new Set([...(summary?.roles ?? []), ...(role ? [role] : [])])].map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label className="fsel">
          <Icon name="users" size={16} />
          <select
            name="scope"
            defaultValue={scope}
            aria-label={recruiterOk ? 'Recruiter' : 'Whose candidates'}
          >
            <option value="mine">My candidates</option>
            <option value="all">{recruiterOk ? 'All recruiters' : 'Everyone’s candidates'}</option>
            {recruiterOk &&
              (recruiters ?? []).map((r) => (
                <option key={r.userId} value={r.userId}>
                  {r.name}
                </option>
              ))}
          </select>
        </label>
        <label className="fsel">
          <Icon name="filter" size={16} />
          <select name="call" defaultValue={callStatus ?? ''} aria-label={colLabel('callStatus')}>
            <option value="">Status</option>
            {CALL_STATUSES.map((x) => (
              <option key={x} value={x}>
                {CALL_LABEL[x]}
              </option>
            ))}
          </select>
        </label>
        <details className="cand-more" open={moreOpen}>
          <summary>
            <Icon name="sliders" size={16} />
            More filters
          </summary>
          <div className="cand-more-body">
            {dateOk && (
              <label>
                Called or added from
                <input type="date" name="from" defaultValue={typed ? from : undefined} max={day} />
              </label>
            )}
            {dateOk && (
              <label>
                To
                <input type="date" name="to" defaultValue={typed ? to : undefined} max={day} />
              </label>
            )}
            <label>
              {colLabel('client')}
              <select name="client" defaultValue={client ?? ''}>
                <option value="">Any</option>
                {(clients ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {colLabel('job')}
              <select name="job" defaultValue={job ?? ''}>
                <option value="">Any</option>
                {(jobs ?? []).map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} ({j.code})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Follow-up
              <select name="follow" defaultValue={follow ?? ''}>
                <option value="">Any</option>
                <option value="today">Due today</option>
                <option value="overdue">Overdue</option>
                <option value="due">Due or overdue</option>
              </select>
            </label>
            <label>
              Exact stage
              <select name="stage" defaultValue={stage ?? ''}>
                <option value="">Any</option>
                {CANDIDATE_STAGES.map((x) => (
                  <option key={x} value={x}>
                    {humanize(x)}
                  </option>
                ))}
              </select>
            </label>
            {filterable.length > 0 && (
              <label>
                Your own column
                <select name="cf" defaultValue={cfKey ?? ''}>
                  <option value="">Any</option>
                  {filterable.map((f) => (
                    <option key={f.internalKey} value={f.internalKey}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {filterable.length > 0 && (
              <label>
                is
                <input
                  name="cfv"
                  defaultValue={cfValue ?? ''}
                  placeholder="Exact value"
                  maxLength={100}
                />
              </label>
            )}
          </div>
        </details>
        <span className="cand-filters-end">
          {(filtered || scope !== 'mine') && (
            <Link
              className="cand-reset"
              href={href(Object.fromEntries([...FILTER_KEYS, 'q'].map((k) => [k, undefined])))}
            >
              Reset
            </Link>
          )}
          <noscript>
            <button className="btn primary">
              <Icon name="filter" size={16} />
              Show
            </button>
          </noscript>
        </span>
      </LiveForm>
      {(savedFilters.length > 0 ||
        (filtered &&
          (sp.q ||
            callStatus ||
            stage ||
            follow ||
            job ||
            client ||
            cfKey ||
            scope === 'all'))) && (
        <div className="row" style={{ marginBottom: 16, flexWrap: 'wrap' }}>
          {savedFilters.length > 0 && <span className="muted">My saved filters:</span>}
          {savedFilters.map((v) => (
            <span key={v.id} className="row" style={{ gap: 4 }}>
              <Link className="btn sm" href={filterHref(v.config.filters ?? {})}>
                {v.name}
              </Link>
              <ActionButton
                method="DELETE"
                path={`/views/${v.id}`}
                back="/recruitment?tab=calling"
                ok="Saved filter deleted"
                button="×"
                confirm={`Delete the saved filter “${v.name}”?`}
              />
            </span>
          ))}
          {filtered &&
            (sp.q || callStatus || stage || follow || job || client || cfKey || scope === 'all') &&
            savedFilters.length < 12 && (
              <Details summary="Save this filter">
                <ActionForm
                  path="/views"
                  back={back}
                  ok="Filter saved. It is listed above the calling sheet."
                  button="Save filter"
                  values={Object.fromEntries(
                    Object.entries({
                      's:entityType': 'candidates',
                      's:config.filters.q': sp.q,
                      's:config.filters.callStatus': callStatus,
                      's:config.filters.stage': stage,
                      's:config.filters.clientId': client,
                      's:config.filters.jobRequirementId': job,
                      's:config.filters.followUp': follow,
                      's:config.filters.cfKey': cfKey,
                      's:config.filters.cfValue': cfValue,
                      'b:config.filters.mine': scope === 'all' ? 'false' : undefined,
                    }).filter(([, v]) => v) as Array<[string, string]>,
                  )}
                  fields={[
                    {
                      name: 's:name',
                      label: 'Name for this filter',
                      required: true,
                      maxLength: 60,
                      placeholder: 'For example: Interested, Acme',
                      hint: 'Only you see it. The date range is not saved.',
                    },
                  ]}
                />
              </Details>
            )}
        </div>
      )}
      {bulk && (
        <BulkBar back={back} recruiters={(recruiters ?? []).map((r) => [r.userId, r.name])} />
      )}
      <div className="cand-table">
        <Table
          sticky
          rows={res.rows}
          rowClass={(c) => (stageBucket(c) === 'selected' ? 'row-ok' : undefined)}
          cols={[
            ...(bulk
              ? [
                  {
                    h: '',
                    tight: true,
                    head: <SelectAll />,
                    c: (c: CandidateView) => <RowCheck id={c.id} name={fullName(c)} />,
                  },
                ]
              : []),
            // The date leads the row when it is the first column chosen, as on a paper calling sheet.
            ...(columns[0] === 'addedAt'
              ? [{ h: colLabel('addedAt'), c: (c: CandidateView) => cell(c, 'addedAt') }]
              : []),
            {
              h:
                field.get('firstName')?.label === 'First name' || !field.get('firstName')
                  ? 'Name'
                  : field.get('firstName')!.label,
              className: 'cand-namecol',
              c: (c) => (
                <div className="stack cand-one">
                  <Link className="cand-name" href={`/recruitment/candidates/${c.id}`}>
                    {fullName(c)}
                  </Link>
                  <span className="muted small">{c.candidateCode}</span>
                </div>
              ),
            },
            ...columns
              .filter((k) => k !== 'addedAt' || columns[0] !== 'addedAt')
              .map((k) => ({ h: colLabel(k), c: (c: CandidateView) => cell(c, k) })),
            {
              h: '',
              head: <ColumnsButton />,
              c: (c) => (
                <RowMenu
                  label={`Actions for ${fullName(c)}`}
                  items={[
                    { href: `/recruitment/candidates/${c.id}`, label: 'Open candidate' },
                    ...(c.phone ? [{ href: `tel:${c.phone}`, label: 'Call', plain: true }] : []),
                    ...(c.email
                      ? [{ href: `mailto:${c.email}`, label: 'Send an email', plain: true }]
                      : []),
                    {
                      href: `/recruitment/candidates/${c.id}?tab=activity`,
                      label: 'Notes and calls',
                    },
                    ...(editable && !archivedView
                      ? [{ href: `/recruitment/candidates/${c.id}#edit`, label: 'Edit details' }]
                      : []),
                    ...(deleteOk && !archivedView
                      ? [{ href: `/recruitment/candidates/${c.id}#archive`, label: 'Delete' }]
                      : []),
                    ...(purgeOk && archivedView
                      ? [
                          { href: `/recruitment/candidates/${c.id}#archive`, label: 'Restore' },
                          {
                            href: `/recruitment/candidates/${c.id}#erase`,
                            label: 'Delete for good',
                          },
                        ]
                      : []),
                  ]}
                />
              ),
            },
          ]}
          empty={
            <Empty icon="phone" title="No candidates match">
              {filtered || bucket
                ? 'Try a different tab, search or filter.'
                : scope === 'mine'
                  ? 'Candidates you add, or that are assigned to you, appear here. Choose “All recruiters” to see the whole database.'
                  : 'Add your first candidate below.'}
            </Empty>
          }
        />
        <div className="cand-foot">
          <span className="muted">
            {total === 0
              ? 'No candidates'
              : `Showing ${first.toLocaleString('en-IN')}–${(first + res.rows.length - 1).toLocaleString('en-IN')} of ${total.toLocaleString('en-IN')} ${total === 1 ? 'candidate' : 'candidates'}`}
          </span>
          <span className="cand-foot-end">
            <LiveForm className="cand-per">
              {hidden(['per'])}
              <span className="muted">Rows per page:</span>
              <AutoSelect name="per" value={per} options={PAGE_SIZES} label="Rows per page" />
              <noscript>
                <button className="btn sm">Show</button>
              </noscript>
            </LiveForm>
            {lastPage > 1 && (
              <nav className="cand-pages" aria-label="Pages">
                {pageNo > 1 ? (
                  <Link
                    href={href({ page: pageNo > 2 ? String(pageNo - 1) : undefined })}
                    aria-label="Previous page"
                  >
                    <Icon name="chevronLeft" size={16} />
                  </Link>
                ) : (
                  <span aria-hidden="true">
                    <Icon name="chevronLeft" size={16} />
                  </span>
                )}
                {pages.map((n, i) => (
                  <span key={n} className="cand-pages-item">
                    {i > 0 && n - pages[i - 1]! > 1 && <i aria-hidden="true">…</i>}
                    <Link
                      href={href({ page: n > 1 ? String(n) : undefined })}
                      aria-current={n === pageNo ? 'page' : undefined}
                      aria-label={`Page ${n}`}
                    >
                      {n}
                    </Link>
                  </span>
                ))}
                {pageNo < lastPage ? (
                  <Link href={href({ page: String(pageNo + 1) })} aria-label="Next page">
                    <Icon name="chevronRight" size={16} />
                  </Link>
                ) : (
                  <span aria-hidden="true">
                    <Icon name="chevronRight" size={16} />
                  </span>
                )}
              </nav>
            )}
          </span>
        </div>
      </div>
      <div id="cand-columns">
        <Details summary="Choose columns">
          <ColumnPicker
            allowed={allowed}
            columns={columns}
            label={colLabel}
            query={query}
            saved={saved}
            addColumn={addColumn}
          />
        </Details>
      </div>
      {create && (
        <AddCandidate
          sp={sp}
          back={back}
          sheet={sheet}
          jobs={openJobs}
          clients={activeClients}
          suggest={suggest}
          salary={salary}
          importer={importer}
          manageFields={addColumn}
        />
      )}
    </>
  );
}

/** One form field for one field of the calling sheet, in the shape the API takes it. Null when it has no place on the form. */
function sheetField(
  f: CandidateFieldView,
  ctx: {
    jobs: JobView[];
    clients: ClientView[];
    salary: boolean;
    job?: string;
    client?: string;
    suggested: boolean;
  },
): import('@/components/ui').FieldSpec | null {
  const base = { label: f.label, required: f.required };
  if (f.custom) {
    const name = `custom.${f.key.slice(3)}`;
    const choices = f.options.map((o) => [o, o] as [string, string]);
    switch (f.valueType) {
      case 'long_text':
        return { ...base, name: `s:${name}`, kind: 'textarea' };
      case 'number':
        return { ...base, name: `n:${name}`, kind: 'number' };
      case 'date':
        return { ...base, name: `d:${name}`, kind: 'date' };
      case 'single_select':
        return { ...base, name: `s:${name}`, kind: 'select', options: choices };
      case 'multi_select':
        return { ...base, name: `l:${name}`, kind: 'multiselect', options: choices };
      case 'checkbox':
        return { ...base, name: `b:${name}`, kind: 'checkbox', required: false };
      case 'email':
        return { ...base, name: `s:${name}`, kind: 'email' };
      case 'phone':
        return { ...base, name: `s:${name}`, kind: 'tel' };
      case 'url':
        return { ...base, name: `s:${name}`, kind: 'url' };
      default:
        return { ...base, name: `s:${name}` };
    }
  }
  const hint = ctx.suggested
    ? 'Suggested from your recent entries. Change it if this call is for another one.'
    : undefined;
  switch (f.key) {
    case 'firstName':
      return { ...base, name: 's:firstName', required: true };
    case 'lastName':
      return { ...base, name: 's:lastName' };
    case 'phone':
      return { ...base, name: 's:phone', kind: 'tel', hint: 'Phone or email is needed.' };
    case 'email':
      return { ...base, name: 's:email', kind: 'email' };
    case 'city':
      return { ...base, name: 's:city' };
    case 'roleTitle':
      return { ...base, name: 's:roleTitle', placeholder: 'For example: Java developer' };
    case 'skills':
      return {
        ...base,
        name: 'l:skills',
        placeholder: 'Java, Spring, SQL',
        hint: 'Separate with commas.',
      };
    case 'languages':
      return {
        ...base,
        name: 'l:languages',
        placeholder: 'Hindi, English, Marathi',
        hint: 'Separate with commas.',
      };
    case 'qualification':
      return { ...base, name: 's:qualification', placeholder: 'For example: B.Tech, MBA' };
    case 'totalExperienceMonths':
      return {
        ...base,
        name: 'n:totalExperienceMonths',
        label: `${f.label} (months)`,
        kind: 'number',
        min: 0,
        hint: '24 means 2 years.',
      };
    case 'noticePeriodDays':
      return {
        ...base,
        name: 'n:noticePeriodDays',
        label: `${f.label} (days)`,
        kind: 'number',
        min: 0,
      };
    case 'currentCtc':
      return ctx.salary
        ? { ...base, name: 's:currentCtc', label: `${f.label} (₹ a year)`, placeholder: '600000' }
        : null;
    case 'expectedCtc':
      return ctx.salary
        ? { ...base, name: 's:expectedCtc', label: `${f.label} (₹ a year)`, placeholder: '800000' }
        : null;
    case 'clientId':
      return ctx.clients.length
        ? {
            ...base,
            name: 'z:clientId',
            kind: 'select',
            value: ctx.client,
            options: ctx.clients.map((c) => [c.id, c.name]),
            hint: ctx.client ? hint : undefined,
          }
        : null;
    case 'jobRequirementId':
      return ctx.jobs.length
        ? {
            ...base,
            name: 'z:jobRequirementId',
            kind: 'select',
            value: ctx.job,
            options: ctx.jobs.map((j) => [j.id, `${j.title} (${j.code})`]),
            hint: ctx.job ? hint : undefined,
          }
        : null;
    case 'source':
      return { ...base, name: 's:source', placeholder: 'Naukri, LinkedIn, referral…' };
    case 'callStatus':
      return {
        ...base,
        name: 's:callStatus',
        kind: 'select',
        options: CALL_STATUSES.filter((s) => s !== 'not_called').map((s) => [s, CALL_LABEL[s]]),
        hint: 'How the call went. The date and time are recorded for you. Leave empty if you have not called yet.',
      };
    case 'note':
      return { ...base, name: 's:note', kind: 'textarea', maxLength: 1000 };
    case 'nextFollowUpAt':
      return {
        ...base,
        name: 't:nextFollowUpAt',
        kind: 'datetime-local',
        hint: 'India time. Needed for a call-back.',
      };
    default:
      return null;
  }
}

/** Manual entry. The company decides the fields, their names and their order; the recruiter only fills them in. */
async function AddCandidate({
  sp,
  back,
  sheet,
  jobs,
  clients,
  suggest,
  salary,
  importer,
  manageFields,
}: {
  sp: Sp;
  back: string;
  sheet: CandidateFieldView[];
  jobs: JobView[];
  clients: ClientView[];
  suggest: CandidateSuggestions | null;
  salary: boolean;
  importer: boolean;
  manageFields: boolean;
}) {
  // The entry is for the job description picked on a chip, else the one being filtered on, else the one used most recently.
  const chosenJob = [sp.fj, sp.job, suggest?.jobs[0]?.id].find(
    (id) => id && jobs.some((j) => j.id === id),
  );
  const jobClient = jobs.find((j) => j.id === chosenJob)?.clientId ?? undefined;
  const chosenClient = [
    sp.fc,
    jobClient,
    sp.client,
    chosenJob ? undefined : suggest?.clients[0]?.id,
  ].find((id) => id && clients.some((c) => c.id === id));
  const suggested = !sp.fj && !sp.fc && !sp.job && !sp.client;
  // Recent ones first in the lists, so the usual choice is one click away.
  const recentFirst = <T extends { id: string }>(all: T[], recent: Array<{ id: string }>) => [
    ...recent.map((r) => all.find((x) => x.id === r.id)).filter((x): x is T => !!x),
    ...all.filter((x) => !recent.some((r) => r.id === x.id)),
  ];
  const ctx = {
    jobs: recentFirst(jobs, suggest?.jobs ?? []),
    clients: recentFirst(clients, suggest?.clients ?? []),
    salary,
    job: chosenJob,
    client: chosenClient,
    suggested,
  };
  const notice =
    (await load<import('@convoy/contracts').PrivacyNoticesView>('/privacy-notices'))
      ?.candidateNotice ?? null;
  const formFields = [
    ...sheet
      .filter((f) => f.visible)
      .map((f) => sheetField(f, ctx))
      .filter((f): f is import('@/components/ui').FieldSpec => f !== null),
    ...(notice
      ? [
          {
            name: 'b:consentGiven',
            label: 'I told the candidate this and they agreed',
            kind: 'checkbox' as const,
            hint: 'Leave it unticked if you have not told them yet; you can record it later on the candidate’s page.',
          },
        ]
      : []),
  ];
  const sep = back.includes('?') ? '&' : '?';
  const pick = (k: 'fj' | 'fc', id: string) =>
    `${back.replace(/[?&](fj|fc)=[^&]*/g, '')}${sep}${k}=${id}#add-candidate`;
  return (
    <div id="add-candidate" className={`cand-modal${sp.error ? ' open' : ''}`}>
      <Card
        title="Add a candidate"
        desc="One row of your calling sheet. The call date and time are recorded when you save. You become their recruiter."
        action={
          <div className="row" style={{ gap: 8 }}>
            {importer && (
              <Link className="btn sm" href="/imports">
                <Icon name="upload" size={14} />
                Import a CSV
              </Link>
            )}
            <Link className="btn sm" href={back} aria-label="Close the add form">
              Close
            </Link>
          </div>
        }
      >
        {suggest && (suggest.jobs.length > 0 || suggest.clients.length > 0) && (
          <div className="suggest" aria-label="Recently used">
            {suggest.jobs.length > 0 && (
              <>
                <span className="muted">Recent job descriptions:</span>
                {suggest.jobs.map((j) => (
                  <Link
                    key={j.id}
                    href={pick('fj', j.id)}
                    aria-current={j.id === chosenJob ? 'true' : undefined}
                    title={`Used ${j.uses} time${j.uses === 1 ? '' : 's'} recently`}
                  >
                    {j.title}
                  </Link>
                ))}
              </>
            )}
            {suggest.clients.length > 0 && (
              <>
                <span className="muted">Recent clients:</span>
                {suggest.clients.map((c) => (
                  <Link
                    key={c.id}
                    href={pick('fc', c.id)}
                    aria-current={c.id === chosenClient ? 'true' : undefined}
                    title={`Used ${c.uses} time${c.uses === 1 ? '' : 's'} recently`}
                  >
                    {c.name}
                  </Link>
                ))}
              </>
            )}
          </div>
        )}
        {notice && (
          <Callout tone="plain" title="Tell the candidate">
            {notice}
          </Callout>
        )}
        <ActionForm
          path="/candidates"
          back={back}
          ok="Candidate added to your calling sheet"
          button="Add candidate"
          fields={formFields}
        />
        <p className="hint" style={{ marginTop: 10 }}>
          {manageFields ? (
            <>
              Rename, reorder, hide or require these fields under{' '}
              <Link href="/settings?tab=calling">Settings → Calling sheet fields</Link>.
            </>
          ) : (
            'Your company admin decides which fields appear here and what they are called.'
          )}
        </p>
      </Card>
    </div>
  );
}

function ColumnPicker({
  allowed,
  columns,
  label,
  query,
  saved,
  addColumn,
}: {
  allowed: string[];
  columns: string[];
  label: (k: string) => string;
  query: Record<string, string | undefined>;
  saved?: ViewView;
  addColumn: boolean;
}) {
  return (
    <div className="columns-picker" style={{ minWidth: 280 }}>
      <form>
        {Object.entries(query)
          .filter(([k, v]) => v && k !== 'col')
          .map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
        <div className="checks">
          {allowed.map((k) => (
            <label key={k}>
              <input type="checkbox" name="col" value={k} defaultChecked={columns.includes(k)} />
              {label(k)}
            </label>
          ))}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn sm">Show these columns</button>
        </div>
      </form>
      <div style={{ marginTop: 10 }}>
        {saved ? (
          <ActionForm
            inline
            method="PATCH"
            path={`/views/${saved.id}`}
            back="/recruitment?tab=calling"
            ok="Columns saved as your default"
            button="Save as my default"
            values={{ 'l:config.columns': columns.join(',') }}
          />
        ) : (
          <ActionForm
            inline
            path="/views"
            back="/recruitment?tab=calling"
            ok="Columns saved as your default"
            button="Save as my default"
            values={{
              's:entityType': 'candidates',
              's:name': 'Calling sheet',
              'l:config.columns': columns.join(','),
            }}
          />
        )}
        {addColumn ? (
          <Details summary="Add a new column">
            <ActionForm
              path="/custom-fields"
              back="/recruitment?tab=calling"
              ok="Column added. Tick it under Choose columns to show it."
              button="Add column"
              values={{ 's:entityType': 'candidate' }}
              fields={[
                {
                  name: 's:label',
                  label: 'Column name',
                  required: true,
                  placeholder: 'e.g. Notice period',
                },
                {
                  name: 's:internalKey',
                  label: 'Internal key',
                  required: true,
                  hint: 'Lowercase letters, digits and _ only, e.g. notice_period. Cannot be changed later.',
                },
                {
                  name: 's:valueType',
                  label: 'Kind of answer',
                  kind: 'select',
                  required: true,
                  options: CUSTOM_VALUE_TYPES.map((t) => [t, humanize(t)]),
                },
                {
                  name: 'l:options',
                  label: 'Choices',
                  kind: 'textarea',
                  hint: 'Only for single select and multi select. One choice per line.',
                },
              ]}
            />
            <p className="hint">Fill it in on each candidate under Custom fields.</p>
          </Details>
        ) : (
          <p className="hint">
            Need another column? Your company admin can add one in Settings, and it appears in this
            list.
          </p>
        )}
      </div>
    </div>
  );
}

/** One cell of My candidates for one field of the calling sheet. */
function pipelineCell(
  c: CandidateView,
  key: string,
  jobs: JobView[],
  clients: ClientView[],
): ReactNode {
  if (key.startsWith('cf:')) {
    const v = c.custom?.[key.slice(3)];
    return v === undefined || v === null || v === ''
      ? '—'
      : Array.isArray(v)
        ? v.join(', ')
        : typeof v === 'boolean'
          ? v
            ? 'Yes'
            : 'No'
          : String(v);
  }
  switch (key) {
    case 'jobRequirementId':
      return jobs.find((j) => j.id === c.jobRequirementId)?.title ?? c.roleTitle ?? '—';
    case 'clientId':
      return (
        clients.find(
          (x) => x.id === (c.clientId ?? jobs.find((j) => j.id === c.jobRequirementId)?.clientId),
        )?.name ?? '—'
      );
    case 'callStatus':
      return <Pill tone={CALL_TONE[c.callStatus]}>{CALL_LABEL[c.callStatus]}</Pill>;
    case 'nextFollowUpAt':
      return c.nextFollowUpAt ? (
        <span
          style={
            Date.parse(c.nextFollowUpAt) < Date.now()
              ? { color: 'var(--danger)', fontWeight: 600 }
              : undefined
          }
        >
          {fmtDateTime(c.nextFollowUpAt)}
        </span>
      ) : (
        '—'
      );
    case 'phone':
      return c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : '—';
    case 'email':
      return c.email ?? '—';
    case 'city':
      return c.city ?? '—';
    case 'roleTitle':
      return c.roleTitle ?? '—';
    case 'skills':
      return c.skills.length ? c.skills.join(', ') : '—';
    case 'languages':
      return c.languages.length ? c.languages.join(', ') : '—';
    case 'qualification':
      return c.qualification ?? '—';
    case 'totalExperienceMonths':
      return years(c.totalExperienceMonths);
    case 'noticePeriodDays':
      return c.noticePeriodDays === null ? '—' : `${c.noticePeriodDays} days`;
    case 'currentCtc':
      return c.currentCtc ? inr(c.currentCtc) : '—';
    case 'expectedCtc':
      return c.expectedCtc ? inr(c.expectedCtc) : '—';
    case 'source':
      return c.source ?? '—';
    default:
      return '—';
  }
}

// ---- my candidates (pipeline) -------------------------------------------------------------------------------------------
async function Pipeline({ sp }: { sp: Sp }) {
  const stage = CANDIDATE_STAGES.find((s) => s === sp.stage);
  const res = await loadPaged<CandidateView>('/candidates', {
    mine: 'true',
    pipeline: 'true',
    limit: '100',
    withCustom: 'true',
  });
  if (res === null) return <NoAccess what="candidates" />;
  const jobs = (await load<JobView[]>('/job-requirements')) ?? [];
  const clients = (await load<ClientView[]>('/clients')) ?? [];
  const sheet = await load<CandidateFieldView[]>('/candidate-fields');
  // The middle columns are the ones the company ticked for My candidates in Settings; the candidate and the stage are always there.
  // Salary columns are only for people allowed to see candidate salaries, whatever the company ticked.
  const salary = await can('candidate.read_salary');
  const chosen = sheet
    ? sheet.filter(
        (f) => f.inPipeline && (salary || (f.key !== 'currentCtc' && f.key !== 'expectedCtc')),
      )
    : [];
  const middle: Array<{ h: string; c: (c: CandidateView) => ReactNode }> = sheet
    ? chosen.map((f) => ({
        h:
          f.key === 'callStatus' && f.label === f.defaultLabel
            ? 'Last call'
            : f.key === 'nextFollowUpAt' && f.label === f.defaultLabel
              ? 'Next follow-up'
              : f.label,
        c: (c: CandidateView) => pipelineCell(c, f.key, jobs, clients),
      }))
    : [
        { h: 'Job description', c: (c) => pipelineCell(c, 'jobRequirementId', jobs, clients) },
        { h: 'Client', c: (c) => pipelineCell(c, 'clientId', jobs, clients) },
        { h: 'Last call', c: (c) => pipelineCell(c, 'callStatus', jobs, clients) },
        { h: 'Next follow-up', c: (c) => pipelineCell(c, 'nextFollowUpAt', jobs, clients) },
      ];
  const order = [
    'screening',
    'submitted_to_client',
    'interview',
    'selected_offer',
    'on_hold',
  ] as const;
  const counts = (s: string) => res.rows.filter((c) => c.stage === s).length;
  const fresh = res.rows.filter(
    (c) => c.callStatus === 'interested' && ['lead_new', 'contacted'].includes(c.stage),
  );
  const rows = stage ? res.rows.filter((c) => c.stage === stage) : res.rows;
  return (
    <>
      <Tiles
        items={[
          { label: 'New interested', value: fresh.length, tone: fresh.length ? 'warn' : undefined },
          ...order.map((s) => ({ label: humanize(s), value: counts(s) })),
        ]}
      />
      {fresh.length > 0 && (
        <Callout tone="info" title={`${fresh.length} interested from calling`}>
          <p>
            They said yes on the phone. Open each one and move them to Screening when you start
            working on them.
          </p>
        </Callout>
      )}
      <nav className="period-tabs" aria-label="Stage">
        <Link href="/recruitment?tab=pipeline" aria-current={!stage ? 'page' : undefined}>
          All ({res.rows.length})
        </Link>
        {order.map((s) => (
          <Link
            key={s}
            href={`/recruitment?tab=pipeline&stage=${s}`}
            aria-current={stage === s ? 'page' : undefined}
          >
            {humanize(s)} ({counts(s)})
          </Link>
        ))}
      </nav>
      <Card
        wide
        desc="Your candidates who are interested or already moving through the hiring steps. Nothing is typed twice: everything you entered on the calling sheet is on the candidate. The last call and the hiring stage are separate, so a call never moves a stage by itself."
      >
        <Table
          sticky
          rows={rows}
          cols={[
            {
              h: 'Candidate',
              c: (c) => (
                <div className="stack">
                  <Link href={`/recruitment/candidates/${c.id}`}>{fullName(c)}</Link>
                  <span className="muted">{c.phone ?? c.email ?? c.candidateCode}</span>
                </div>
              ),
            },
            { h: 'Stage', c: (c) => <Pill tone={STAGE_TONE[c.stage]}>{humanize(c.stage)}</Pill> },
            ...middle,
            {
              h: '',
              c: (c) => (
                <Link className="btn sm" href={`/recruitment/candidates/${c.id}`}>
                  Open
                </Link>
              ),
            },
          ]}
          empty={
            <Empty icon="users" title="Your pipeline is empty">
              Mark candidates as Interested on the calling sheet and they appear here.
            </Empty>
          }
        />
      </Card>
      {res.next && <p className="muted">Showing your 100 most recently updated candidates.</p>}
    </>
  );
}

// ---- interviews ---------------------------------------------------------------------------------------------------------
async function Interviews({ sp }: { sp: Sp }) {
  const when = sp.when === 'past' ? 'past' : 'upcoming';
  const scope =
    sp.scope === 'all'
      ? 'all'
      : sp.scope === 'mine' || (await can('candidate.create'))
        ? 'mine'
        : 'all'; // view-only (HR) starts on everyone's
  const now = Date.now();
  const range =
    when === 'upcoming'
      ? {
          from: new Date(now - 2 * 3_600_000).toISOString(),
          to: new Date(now + 60 * 86_400_000).toISOString(),
        }
      : { from: new Date(now - 90 * 86_400_000).toISOString(), to: new Date(now).toISOString() };
  const rows = await load<InterviewView[]>('/interviews', {
    ...range,
    mine: scope === 'mine' ? 'true' : undefined,
  });
  if (rows === null) return <NoAccess what="interviews" />;
  const update = await can('candidate.update');
  const mine = update
    ? ((
        await loadPaged<CandidateView>('/candidates', {
          mine: 'true',
          pipeline: 'true',
          limit: '100',
        })
      )?.rows ?? [])
    : [];
  const back = `/recruitment?tab=interviews&when=${when}&scope=${scope}`;
  const list = when === 'past' ? [...rows].reverse() : rows;
  return (
    <>
      <nav className="period-tabs" aria-label="Which interviews">
        <Link
          href={`/recruitment?tab=interviews&when=upcoming&scope=${scope}`}
          aria-current={when === 'upcoming' ? 'page' : undefined}
        >
          Upcoming
        </Link>
        <Link
          href={`/recruitment?tab=interviews&when=past&scope=${scope}`}
          aria-current={when === 'past' ? 'page' : undefined}
        >
          Past 90 days
        </Link>
        <Link
          href={`/recruitment?tab=interviews&when=${when}&scope=${scope === 'mine' ? 'all' : 'mine'}`}
        >
          {scope === 'mine' ? 'Show everyone’s' : 'Show only mine'}
        </Link>
      </nav>
      <Card
        wide
        desc="Times are India time. To move an interview, use “Reschedule or edit”: it changes the same interview, so nothing is duplicated. After it, record how it went: the result stays on the candidate's record."
      >
        <Table
          sticky
          rows={list}
          cols={[
            {
              h: 'When',
              c: (i) => (
                <div className="stack">
                  <strong>{fmtDateTime(i.scheduledAt)}</strong>
                  <span className="muted">{i.durationMinutes} min</span>
                </div>
              ),
            },
            {
              h: 'Candidate',
              c: (i) => (
                <div className="stack">
                  <Link href={`/recruitment/candidates/${i.candidateId}`}>{i.candidateName}</Link>
                  <span className="muted">{i.roundName}</span>
                </div>
              ),
            },
            { h: 'Client', c: (i) => i.clientName ?? <span className="muted">In-house</span> },
            {
              h: 'Job description',
              c: (i) =>
                i.jobRequirementId && i.jobTitle ? (
                  <Link href={`/recruitment/jobs/${i.jobRequirementId}`}>{i.jobTitle}</Link>
                ) : (
                  '—'
                ),
            },
            {
              h: 'Mode',
              c: (i) => (
                <div className="stack">
                  <span>{humanize(i.mode)}</span>
                  {i.location &&
                    (/^https?:\/\//.test(i.location) ? (
                      <a href={i.location} target="_blank" rel="noreferrer noopener">
                        Join link
                      </a>
                    ) : (
                      <span className="muted">{i.location}</span>
                    ))}
                </div>
              ),
            },
            { h: 'Interviewer', c: (i) => i.interviewer ?? '—' },
            {
              h: 'Status',
              c: (i) => (
                <Pill
                  tone={
                    i.status === 'completed' ? 'ok' : i.status === 'scheduled' ? 'info' : 'warn'
                  }
                >
                  {i.status === 'no_show' ? 'Did not turn up' : humanize(i.status)}
                </Pill>
              ),
            },
            {
              h: 'Outcome and feedback',
              c: (i) =>
                i.outcome || i.feedback ? (
                  <div className="stack">
                    {i.outcome && (
                      <Pill
                        tone={
                          i.outcome === 'rejected'
                            ? 'bad'
                            : i.outcome === 'selected'
                              ? 'ok'
                              : undefined
                        }
                      >
                        {humanize(i.outcome)}
                      </Pill>
                    )}
                    {i.feedback && <span className="muted">{i.feedback}</span>}
                  </div>
                ) : (
                  <span className="muted">—</span>
                ),
            },
            {
              h: '',
              c: (i) =>
                update &&
                i.status === 'scheduled' && (
                  <>
                    <Details summary="Reschedule or edit">
                      {/* The same interview is changed in place, so moving it never leaves a second copy behind. */}
                      <ActionForm
                        method="PATCH"
                        path={`/interviews/${i.id}`}
                        back={back}
                        ok="Interview updated"
                        button="Save changes"
                        fields={[
                          {
                            name: 't:scheduledAt',
                            label: 'New date and time',
                            kind: 'datetime-local',
                            required: true,
                            value: new Date(Date.parse(i.scheduledAt) + 5.5 * 3_600_000)
                              .toISOString()
                              .slice(0, 16),
                            hint: 'India time.',
                          },
                          {
                            name: 's:roundName',
                            label: 'Round',
                            value: i.roundName,
                            required: true,
                          },
                          {
                            name: 'n:durationMinutes',
                            label: 'Minutes',
                            kind: 'number',
                            min: 5,
                            value: i.durationMinutes,
                          },
                          {
                            name: 's:mode',
                            label: 'Mode',
                            kind: 'select',
                            required: true,
                            value: i.mode,
                            options: INTERVIEW_MODES.map((m) => [m, humanize(m)]),
                          },
                          {
                            name: 'z:interviewer',
                            label: 'Interviewer',
                            value: i.interviewer ?? '',
                          },
                          { name: 'z:location', label: 'Link or address', value: i.location ?? '' },
                        ]}
                      />
                    </Details>
                    <Details summary="Record result">
                      <ActionForm
                        method="PATCH"
                        path={`/interviews/${i.id}`}
                        back={back}
                        ok="Interview updated"
                        button="Save"
                        fields={[
                          {
                            name: 's:status',
                            label: 'What happened',
                            kind: 'select',
                            required: true,
                            value: 'completed',
                            options: [
                              ['completed', 'It took place'],
                              ['no_show', 'Candidate did not turn up'],
                              ['cancelled', 'Cancelled'],
                            ],
                          },
                          {
                            name: 'z:outcome',
                            label: 'Result',
                            kind: 'select',
                            options: INTERVIEW_OUTCOMES.map((o) => [o, humanize(o)]),
                            hint: 'Only when it took place.',
                          },
                          { name: 's:feedback', label: 'Feedback', kind: 'textarea' },
                        ]}
                      />
                    </Details>
                  </>
                ),
            },
          ]}
          empty={
            <Empty
              icon="calendar"
              title={
                when === 'upcoming'
                  ? 'No interviews coming up'
                  : 'No interviews in the last 90 days'
              }
            >
              {update ? 'Schedule one below, or from a candidate’s page.' : ''}
            </Empty>
          }
        />
      </Card>
      {update && (
        <Card
          title="Schedule an interview"
          desc="The candidate moves to the Interview stage if they were earlier in the pipeline. Their recruiter is told if it is not you."
        >
          {mine.length === 0 ? (
            <Empty icon="users" title="No candidates in your pipeline">
              Mark a candidate as Interested first, or schedule from their page.
            </Empty>
          ) : (
            <ActionForm
              path="/interviews"
              back={back}
              ok="Interview scheduled"
              button="Schedule"
              fields={interviewFields(mine)}
            />
          )}
        </Card>
      )}
    </>
  );
}

// ---- placements ---------------------------------------------------------------------------------------------------------
const EARNING_LABEL: Record<EarningStatus, string> = {
  pending: 'Pending',
  eligible: 'Eligible, awaiting approval',
  approved: 'Approved',
  paid: 'Paid',
  void: 'Void',
};
const EARNING_TONE: Record<EarningStatus, 'ok' | 'warn' | 'bad' | 'info' | undefined> = {
  pending: undefined,
  eligible: 'warn',
  approved: 'info',
  paid: 'ok',
  void: 'bad',
};

async function Placements({ sp }: { sp: Sp }) {
  const scope =
    sp.scope === 'all'
      ? 'all'
      : sp.scope === 'mine' || (await can('candidate.create'))
        ? 'mine'
        : 'all'; // view-only (HR) starts on everyone's
  const rows = await load<PlacementView[]>('/placements', {
    mine: scope === 'mine' ? 'true' : undefined,
  });
  if (rows === null) return <NoAccess what="placements" />;
  const days = (await load<IncentiveRules>('/incentive-rules'))?.eligibilityDays ?? 90;
  const recruiters = scope === 'all' ? ((await load<RecruiterView[]>('/recruiters')) ?? []) : [];
  const thisMonth = today().slice(0, 7);
  return (
    <>
      <Tiles
        items={[
          {
            label: 'Placed this month',
            value: rows.filter((p) => p.joinedOn.startsWith(thisMonth)).length,
            tone: 'ok',
          },
          { label: 'Placed in total', value: rows.length },
        ]}
      />
      <nav className="period-tabs" aria-label="Whose placements">
        <Link
          href="/recruitment?tab=placements&scope=mine"
          aria-current={scope === 'mine' ? 'page' : undefined}
        >
          My placements
        </Link>
        <Link
          href="/recruitment?tab=placements&scope=all"
          aria-current={scope === 'all' ? 'page' : undefined}
        >
          Everyone&apos;s
        </Link>
      </nav>
      <Card
        wide
        desc={`Candidates who joined. A placement counts towards the recruiter's closures in the month they joined. An incentive for a placement becomes eligible ${days} days after joining (the date shown) and counts as earned only after your company approves it.`}
      >
        <Table
          sticky
          rows={rows}
          cols={[
            {
              h: 'Candidate',
              c: (p) => (
                <div className="stack">
                  <Link href={`/recruitment/candidates/${p.candidateId}`}>{p.candidateName}</Link>
                  <span className="muted">{p.candidateCode}</span>
                </div>
              ),
            },
            { h: 'Client', c: (p) => p.clientName ?? <span className="muted">In-house</span> },
            {
              h: 'Job description',
              c: (p) =>
                p.jobRequirementId && p.jobTitle ? (
                  <Link href={`/recruitment/jobs/${p.jobRequirementId}`}>{p.jobTitle}</Link>
                ) : (
                  (p.roleTitle ?? '—')
                ),
            },
            { h: 'Joining date', c: (p) => fmtDate(p.joinedOn) },
            { h: 'Final status', c: (p) => <Pill tone="ok">{humanize(p.finalStatus)}</Pill> },
            {
              h: 'Incentive',
              c: (p) =>
                p.incentiveStatus ? (
                  <div className="stack">
                    <Pill tone={EARNING_TONE[p.incentiveStatus]}>
                      {EARNING_LABEL[p.incentiveStatus]}
                    </Pill>
                    {p.incentiveStatus === 'pending' && (
                      <span className="muted">Eligible from {fmtDate(p.incentiveEligibleOn)}</span>
                    )}
                  </div>
                ) : (
                  <span className="muted">
                    {p.incentiveEligibleOn > today()
                      ? `Eligible from ${fmtDate(p.incentiveEligibleOn)}`
                      : 'Not recorded yet'}
                  </span>
                ),
            },
            ...(scope === 'all'
              ? [
                  {
                    h: 'Recruiter',
                    c: (p: PlacementView) =>
                      recruiters.find((r) => r.userId === p.recruiterUserId)?.name ?? '—',
                  },
                ]
              : []),
            {
              h: '',
              c: (p) => (
                <div className="row">
                  <Link
                    className="btn sm"
                    href={`/recruitment/candidates/${p.candidateId}?tab=history`}
                  >
                    History
                  </Link>
                  {p.convertedEmployeeId && (
                    <Link className="btn sm" href={`/employees/${p.convertedEmployeeId}`}>
                      Employee record
                    </Link>
                  )}
                </div>
              ),
            },
          ]}
          empty={
            <Empty icon="check" title="No placements yet">
              When a candidate you recruit joins, they appear here.
            </Empty>
          }
        />
      </Card>
    </>
  );
}

const APPLIES = { client: 'client closure', in_house: 'in-house hire', both: 'closure' } as const;
const SOURCE_LABEL: Record<EarningView['source'], string> = {
  manual: '',
  policy: 'By policy',
  task: 'For a finished task',
  rule: 'By a bonus or reward rule',
};
const RULE_LABEL: Record<RuleStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  retired: 'Retired',
};
const RULE_OPTION: Record<RuleStatus, string> = {
  draft: 'Draft: saved, records nothing yet',
  active: 'Active: records an incentive for every closure',
  retired: 'Retired: switched off',
};
const RULE_TONE: Record<RuleStatus, 'ok' | 'warn' | undefined> = {
  draft: 'warn',
  active: 'ok',
  retired: undefined,
};
const PERIOD_LABEL: Record<RewardRuleView['period'], string> = {
  month: 'month',
  quarter: 'quarter',
  half_year: 'half-year',
  year: 'year',
};
const rewardFields = (r: RewardRuleView | null) => [
  {
    name: 's:name',
    label: 'Name',
    required: true,
    maxLength: 100,
    value: r?.name ?? '',
    placeholder: 'For example: 5 closures in a month',
  },
  {
    name: 's:kind',
    label: 'Recorded as',
    kind: 'select' as const,
    required: true,
    value: r?.kind ?? 'reward',
    options: [
      ['reward', 'Reward'],
      ['bonus', 'Bonus'],
    ] as Array<[string, string]>,
  },
  {
    name: 's:period',
    label: 'Period',
    kind: 'select' as const,
    required: true,
    value: r?.period ?? 'month',
    options: (['month', 'quarter', 'half_year', 'year'] as const).map(
      (p) => [p, `Each ${PERIOD_LABEL[p]}`] as [string, string],
    ),
  },
  {
    name: 'n:threshold',
    label: 'Closures to reach',
    kind: 'number' as const,
    min: 1,
    required: true,
    value: r?.threshold ?? 5,
  },
  {
    name: 's:amount',
    label: 'Amount (₹)',
    required: true,
    placeholder: '5000.00',
    value: r?.amount ?? '',
  },
  {
    name: 'd:effectiveFrom',
    label: 'Counts closures from',
    kind: 'date' as const,
    required: true,
    value: r?.effectiveFrom ?? today(),
    hint: 'A period that started before this date is not counted.',
  },
];
const APPLIES_OPTION = {
  client: 'Candidates who joined a client',
  in_house: 'Candidates hired into our own company',
  both: 'Both',
} as const;

// ---- earnings -----------------------------------------------------------------------------------------------------------
async function Earnings({ perf, manage }: { perf: boolean; manage: boolean }) {
  const rows = await load<EarningView[]>('/recruiter-earnings');
  if (rows === null) return <NoAccess what="earnings" />;
  const recruiters = perf ? ((await load<RecruiterView[]>('/recruiters')) ?? []) : [];
  const placements = manage ? ((await load<PlacementView[]>('/placements')) ?? []) : [];
  const rules = await load<IncentiveRules>('/incentive-rules');
  const [preview, rewardRules] = await Promise.all([
    manage ? load<IncentivePreview>('/incentive-rules/preview') : null,
    load<RewardRuleView[]>('/reward-rules'),
  ]);
  const liveRules = (rewardRules ?? []).filter((r) => manage || r.status === 'active');
  const days = rules?.eligibilityDays ?? 90;
  const auto = rules?.auto ?? null;
  const back = '/recruitment?tab=earnings';
  const sum = (statuses: EarningStatus[]) =>
    inr(
      (
        rows
          .filter((r) => statuses.includes(r.status))
          .reduce((n, r) => n + Math.round(Number(r.amount) * 100), 0) / 100
      ).toFixed(2),
    );
  return (
    <>
      {perf && manage && (
        <Tiles
          items={[
            {
              label: 'Waiting for your approval',
              value: rows.filter((r) => r.status === 'eligible').length,
              tone: rows.some((r) => r.status === 'eligible') ? 'warn' : 'ok',
            },
            {
              label: 'Pending, not eligible yet',
              value: rows.filter((r) => r.status === 'pending').length,
            },
            { label: 'Approved, not paid yet', value: sum(['approved']), tone: 'strong' },
            { label: 'Paid', value: sum(['paid']), tone: 'ok' },
          ]}
        />
      )}
      {!perf && (
        <Tiles
          items={[
            { label: 'Pending', value: sum(['pending']) },
            { label: 'Eligible, awaiting approval', value: sum(['eligible']), tone: 'warn' },
            { label: 'Approved, not paid yet', value: sum(['approved']), tone: 'strong' },
            { label: 'Paid', value: sum(['paid']), tone: 'ok' },
          ]}
        />
      )}
      <p className="ledger-steps">
        <b>How an entry moves:</b> Pending (waiting for its eligibility date, {days} days after the
        candidate joined) → Eligible (waiting for approval) → Approved → Paid. Only “Paid” means the
        money has been paid.
      </p>
      <Card
        wide
        desc={
          perf
            ? 'Incentives, bonuses and rewards recorded for recruiters. A mistake is voided with a reason, never deleted.'
            : 'Incentives, bonuses and rewards your company has recorded for you, and where each one stands.'
        }
      >
        <Table
          sticky
          rows={rows}
          cols={[
            { h: 'Date', c: (r) => fmtDate(r.earnedOn) },
            ...(perf
              ? [
                  {
                    h: 'Recruiter',
                    c: (r: EarningView) =>
                      recruiters.find((x) => x.userId === r.userId)?.name ?? '—',
                  },
                ]
              : []),
            {
              h: 'Kind',
              c: (r) => (
                <div className="stack">
                  <Pill tag>{humanize(r.kind)}</Pill>
                  {r.source !== 'manual' && <span className="muted">{SOURCE_LABEL[r.source]}</span>}
                </div>
              ),
            },
            {
              h: 'For',
              c: (r) => (
                <div className="stack">
                  <strong>{r.title}</strong>
                  {r.candidateId && r.candidateName && (
                    <Link href={`/recruitment/candidates/${r.candidateId}`}>
                      Placement: {r.candidateName}
                    </Link>
                  )}
                  {r.note && <span className="muted">{r.note}</span>}
                </div>
              ),
            },
            {
              h: 'Amount',
              right: true,
              c: (r) =>
                r.status === 'void' ? (
                  <s className="muted">{inr(r.amount)}</s>
                ) : (
                  <strong>{inr(r.amount)}</strong>
                ),
            },
            {
              h: 'Eligible from',
              c: (r) => (r.eligibleOn ? fmtDate(r.eligibleOn) : <span className="muted">—</span>),
            },
            {
              h: 'Status',
              c: (r) => (
                <div className="stack">
                  <Pill tone={EARNING_TONE[r.status]}>
                    {r.status === 'void' ? `Void: ${r.voidReason}` : EARNING_LABEL[r.status]}
                  </Pill>
                  {r.status === 'paid' && r.paidOn && (
                    <span className="muted">Paid {fmtDate(r.paidOn)}</span>
                  )}
                </div>
              ),
            },
            {
              h: '',
              c: (r) =>
                manage &&
                r.status !== 'void' && (
                  <div className="row">
                    {r.status === 'eligible' && (
                      <ActionButton
                        path={`/recruiter-earnings/${r.id}/approve`}
                        back={back}
                        ok="Approved"
                        button="Approve"
                        tone="primary"
                      />
                    )}
                    {r.status === 'approved' && (
                      <Details summary="Mark as paid">
                        <ActionForm
                          path={`/recruiter-earnings/${r.id}/pay`}
                          back={back}
                          ok="Marked as paid"
                          button="Mark as paid"
                          fields={[
                            {
                              name: 'd:paidOn',
                              label: 'Paid on',
                              kind: 'date',
                              required: true,
                              value: today(),
                            },
                          ]}
                        />
                      </Details>
                    )}
                    <Details summary="Void">
                      <ActionForm
                        path={`/recruiter-earnings/${r.id}/void`}
                        back={back}
                        ok="Entry voided"
                        button="Void entry"
                        tone="danger"
                        fields={[{ name: 's:reason', label: 'Why', required: true }]}
                      />
                    </Details>
                  </div>
                ),
            },
          ]}
          empty={
            <Empty icon="gift" title="Nothing recorded yet">
              {perf
                ? 'Record an incentive, bonus or reward below.'
                : 'When your company records an incentive, bonus or reward for you, it appears here.'}
            </Empty>
          }
        />
      </Card>
      {manage && (
        <Card
          title="Record an incentive, bonus or reward"
          desc={`Choose the placement an incentive is for and it stays pending until the candidate has completed the eligibility period (${days} days after joining), then waits for approval. Without a placement or a later date it is approved straight away. Nothing is paid by recording it.`}
        >
          <ActionForm
            path="/recruiter-earnings"
            back={back}
            ok="Recorded"
            button="Record"
            fields={[
              {
                name: 's:userId',
                label: 'Recruiter',
                kind: 'select',
                required: true,
                options: recruiters.map((r) => [r.userId, r.name]),
              },
              {
                name: 's:kind',
                label: 'Kind',
                kind: 'select',
                required: true,
                options: EARNING_KINDS.map((k) => [k, humanize(k)]),
              },
              { name: 's:amount', label: 'Amount (₹)', required: true, placeholder: '5000.00' },
              {
                name: 'd:earnedOn',
                label: 'Earned on',
                kind: 'date',
                required: true,
                value: today(),
              },
              {
                name: 's:candidateId',
                label: 'For placement',
                kind: 'select',
                options: placements.map((p) => [
                  p.candidateId,
                  `${p.candidateName} · joined ${fmtDate(p.joinedOn)}${p.clientName ? ` · ${p.clientName}` : ''}`,
                ]),
                hint: 'Optional. Must be a placement of the recruiter chosen above.',
              },
              {
                name: 'd:eligibleOn',
                label: 'Eligible from',
                kind: 'date',
                hint: `Optional. Leave empty to use joining date + ${days} days for a placement incentive.`,
              },
              {
                name: 's:title',
                label: 'What it is for',
                required: true,
                placeholder: 'For example: 5 closures in March',
              },
              { name: 's:note', label: 'Note', kind: 'textarea' },
            ]}
          />
        </Card>
      )}
      {manage && (
        <Card
          title="Incentive policy"
          desc="With the policy on, a fixed incentive is recorded by itself for the recruiter the moment their candidate joins. It starts as Pending, becomes Eligible after the eligibility period, and is still approved and paid by a person. One closure never gets two incentives. Changing the policy does not touch entries already recorded."
        >
          {auto ? (
            <p className="muted">
              <Pill tone={RULE_TONE[auto.status]}>{RULE_LABEL[auto.status]}</Pill>{' '}
              {auto.status === 'active'
                ? `${inr(auto.amount)} for each ${APPLIES[auto.appliesTo]} from ${fmtDate(auto.effectiveFrom)}${auto.effectiveTo ? ` to ${fmtDate(auto.effectiveTo)}` : ''}.`
                : auto.status === 'draft'
                  ? 'Saved but not running: nothing is recorded until you make it active.'
                  : 'Retired: it records nothing any more. Entries it already made are kept.'}
            </p>
          ) : (
            <p className="muted">No policy yet. Incentives are recorded by hand above.</p>
          )}
          {auto && preview && (
            <Callout tone="plain">
              <p>
                Try it first: over the last {preview.days} days this policy would have covered{' '}
                <strong>{preview.closures}</strong>{' '}
                {preview.closures === 1 ? 'closure' : 'closures'}, {inr(preview.total)} in all. This
                is only a calculation; nothing was recorded.
              </p>
            </Callout>
          )}
          <ActionForm
            method="PUT"
            path="/incentive-rules"
            back={back}
            ok="Incentive policy saved"
            button="Save policy"
            fields={[
              {
                name: 's:auto.status',
                label: 'Where the policy stands',
                kind: 'select',
                required: true,
                value: auto?.status ?? 'draft',
                options: RULE_STATUSES.map((s) => [s, RULE_OPTION[s]]),
                hint: 'Save it as a draft first to see what it would do, then make it active.',
              },
              {
                name: 's:auto.amount',
                label: 'Amount for each closure (₹)',
                required: true,
                placeholder: '5000.00',
                value: auto?.amount ?? '',
              },
              {
                name: 's:auto.appliesTo',
                label: 'Which closures',
                kind: 'select',
                required: true,
                value: auto?.appliesTo ?? 'both',
                options: INCENTIVE_APPLIES_TO.map((k) => [k, APPLIES_OPTION[k]]),
              },
              {
                name: 'd:auto.effectiveFrom',
                label: 'For candidates joining from',
                kind: 'date',
                required: true,
                value: auto?.effectiveFrom ?? today(),
                hint: 'Candidates who joined before this date are not included.',
              },
              {
                name: 'z:auto.effectiveTo',
                label: 'Until (last joining date)',
                kind: 'date',
                value: auto?.effectiveTo ?? '',
                hint: 'Optional. Leave empty to keep the policy running until you switch it off.',
              },
            ]}
          />
        </Card>
      )}
      {(manage || liveRules.length > 0) && (
        <Card
          wide
          title="Bonus and reward rules"
          desc={
            manage
              ? 'A rule says: reach this many closures in a period and this amount is recorded. It is recorded as pending for the recruiter the moment they reach the number, once per period, and is still approved and paid by a person. A rule that is live cannot be reworded, only retired, so nobody’s promise changes under them.'
              : 'What your company has promised for reaching a number of closures. An amount is recorded for you when you reach it, and is paid after approval.'
          }
        >
          <Table
            rows={liveRules}
            cols={[
              { h: 'Rule', c: (r) => <strong>{r.name}</strong> },
              {
                h: 'Promise',
                c: (r) =>
                  `${r.threshold} ${r.threshold === 1 ? 'closure' : 'closures'} in a ${PERIOD_LABEL[r.period]} → ${inr(r.amount)} ${r.kind}`,
              },
              { h: 'From', c: (r) => fmtDate(r.effectiveFrom) },
              {
                h: 'Status',
                c: (r) => <Pill tone={RULE_TONE[r.status]}>{RULE_LABEL[r.status]}</Pill>,
              },
              ...(manage
                ? [
                    {
                      h: 'This period',
                      c: (r: RewardRuleView) => (
                        <div className="stack">
                          <span>
                            {r.qualifyNow}{' '}
                            {r.qualifyNow === 1 ? 'recruiter has' : 'recruiters have'} reached it
                          </span>
                          <span className="muted">
                            {fmtDate(r.periodFrom)} to {fmtDate(r.periodTo)}
                          </span>
                        </div>
                      ),
                    },
                    {
                      h: '',
                      c: (r: RewardRuleView) => (
                        <div className="row">
                          {r.status === 'draft' && (
                            <ActionButton
                              method="PATCH"
                              path={`/reward-rules/${r.id}`}
                              back={back}
                              ok="The rule is live"
                              values={{ 's:status': 'active' }}
                              button="Make active"
                              tone="primary"
                              confirm={`Make “${r.name}” live? From now on it records ${inr(r.amount)} for every recruiter who reaches ${r.threshold} closures in a ${PERIOD_LABEL[r.period]}. Its terms cannot be changed afterwards.`}
                            />
                          )}
                          {r.status === 'draft' && (
                            <Details summary="Edit">
                              <ActionForm
                                method="PATCH"
                                path={`/reward-rules/${r.id}`}
                                back={back}
                                ok="Rule saved"
                                button="Save"
                                fields={rewardFields(r)}
                              />
                            </Details>
                          )}
                          {r.status !== 'retired' && (
                            <ActionButton
                              method="PATCH"
                              path={`/reward-rules/${r.id}`}
                              back={back}
                              ok="Rule retired"
                              values={{ 's:status': 'retired' }}
                              button="Retire"
                              tone="danger"
                              confirm={`Retire “${r.name}”? It records nothing from now on. Entries it already made are kept.`}
                            />
                          )}
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
            empty={
              <Empty icon="gift" title="No rules yet">
                Add one below. It starts as a draft.
              </Empty>
            }
          />
          {manage && (
            <Details summary="Add a rule">
              <ActionForm
                path="/reward-rules"
                back={back}
                ok="Rule saved as a draft. Make it active when you are ready."
                button="Save as draft"
                fields={rewardFields(null)}
              />
            </Details>
          )}
        </Card>
      )}
      {manage && (
        <Card
          title="Incentive eligibility period"
          desc="How many days after a candidate joins their placement incentive becomes eligible for approval. A change applies to incentives recorded from now on: entries already recorded keep their date."
        >
          <ActionForm
            inline
            method="PUT"
            path="/incentive-rules"
            back={back}
            ok="Eligibility period saved"
            button="Save"
            fields={[
              {
                name: 'n:eligibilityDays',
                label: 'Days after joining',
                kind: 'number',
                min: 0,
                max: 730,
                required: true,
                value: days,
              },
            ]}
          />
        </Card>
      )}
    </>
  );
}

// ---- team (for leads and administrators) --------------------------------------------------------------------------------
async function Team({ sp, manage }: { sp: Sp; manage: boolean }) {
  const recruiters = await load<RecruiterView[]>('/recruiters');
  if (recruiters === null) return <NoAccess what="the team view" />;
  const month =
    sp.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : today().slice(0, 7);
  const perf = await Promise.all(
    recruiters.map(async (r) => {
      const [p, a] = await Promise.all([
        load<PerformanceView>('/recruiter-performance', {
          period: 'month',
          userId: r.userId,
          on: `${month}-01`,
        }),
        load<RecruiterReport>('/recruiter-report', {
          period: 'month',
          userId: r.userId,
          on: `${month}-01`,
        }),
      ]);
      return { r, p, a };
    }),
  );
  return (
    <>
      <form className="row card" style={{ marginBottom: 16 }}>
        <input type="hidden" name="tab" value="team" />
        <label>
          Month
          <input type="month" name="month" defaultValue={month} />
        </label>
        <button className="btn">Show</button>
      </form>
      <Card
        wide
        title={`Recruiters · ${fmtMonth(month)}`}
        desc="Calls, interested candidates and interviews are counted in the month, with the same rules as each recruiter’s own report. Closures count candidates who joined in the month. Pending counts are as of today."
      >
        <Table
          rows={perf}
          cols={[
            {
              h: 'Recruiter',
              c: ({ r }) => (
                <div className="stack">
                  <strong>{r.name}</strong>
                  <span className="muted">{r.email}</span>
                </div>
              ),
            },
            { h: 'Calls', right: true, c: ({ a }) => a?.totals.calls ?? '—' },
            { h: 'Interested', right: true, c: ({ a }) => a?.totals.interested ?? '—' },
            { h: 'Interviews', right: true, c: ({ a }) => a?.totals.interviews ?? '—' },
            { h: 'Closures', right: true, c: ({ p }) => <strong>{p?.closures ?? '—'}</strong> },
            { h: 'Target', right: true, c: ({ p }) => p?.target ?? '—' },
            {
              h: 'Achieved',
              right: true,
              c: ({ p }) =>
                p?.achievementPercent === null || p === null ? (
                  '—'
                ) : (
                  <Pill
                    tone={
                      p.achievementPercent >= 100
                        ? 'ok'
                        : p.achievementPercent >= 50
                          ? undefined
                          : 'warn'
                    }
                  >
                    {p.achievementPercent}%
                  </Pill>
                ),
            },
            { h: 'Pending closures', right: true, c: ({ p }) => p?.pendingClosures ?? '—' },
            { h: 'Pending selection', right: true, c: ({ p }) => p?.pendingSelection ?? '—' },
            { h: 'Incentives', right: true, c: ({ p }) => (p ? inr(p.earnings.incentive) : '—') },
          ]}
          empty={
            <Empty icon="users" title="No recruiters yet">
              Give people the Recruiter role under Users &amp; roles.
            </Empty>
          }
        />
      </Card>
      {manage && recruiters.length > 0 && (
        <Card
          title="Set a monthly target"
          desc="Targets are per month. Quarter, half-year and year targets are the sum of their months. Setting a month again replaces it."
        >
          <ActionForm
            method="PUT"
            path="/recruiter-targets"
            back={`/recruitment?tab=team&month=${month}`}
            ok="Target saved"
            button="Save target"
            fields={[
              {
                name: 's:userId',
                label: 'Recruiter',
                kind: 'select',
                required: true,
                options: recruiters.map((r) => [r.userId, r.name]),
              },
              { name: 's:month', label: 'Month', kind: 'month', required: true, value: month },
              {
                name: 'n:targetClosures',
                label: 'Target closures',
                kind: 'number',
                min: 0,
                required: true,
              },
            ]}
          />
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
        <Table
          rows={rows}
          cols={[
            { h: 'Code', c: (r) => r.code },
            { h: 'Name', c: (r) => r.name },
            { h: 'Contact', c: (r) => `${c(r, 'name')} · ${c(r, 'email')}` },
            {
              h: 'Status',
              c: (r) => <Pill tone={r.status === 'active' ? 'ok' : undefined}>{r.status}</Pill>,
            },
            {
              h: '',
              c: (r) =>
                manage && (
                  <ActionForm
                    inline
                    method="PATCH"
                    path={`/clients/${r.id}`}
                    back={back}
                    ok="Client updated"
                    button="Set"
                    fields={[
                      {
                        name: 's:status',
                        label: 'Status',
                        kind: 'select',
                        required: true,
                        value: r.status,
                        options: CLIENT_STATUSES.map((s) => [s, humanize(s)]),
                      },
                    ]}
                  />
                ),
            },
          ]}
          empty={
            <Empty icon="building" title="No clients yet">
              Add the companies you recruit for below.
            </Empty>
          }
        />
      </Card>
      {manage && (
        <Card title="Add a client">
          <ActionForm
            path="/clients"
            back={back}
            ok="Client added"
            button="Add client"
            fields={[
              { name: 's:code', label: 'Code', required: true },
              { name: 's:name', label: 'Name', required: true },
              { name: 's:contact.name', label: 'Contact person' },
              { name: 's:contact.email', label: 'Contact email', kind: 'email' },
              { name: 's:contact.phone', label: 'Contact phone', kind: 'tel' },
            ]}
          />
        </Card>
      )}
    </>
  );
}
