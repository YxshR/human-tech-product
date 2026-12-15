import {
  ACTIVITY_TYPES,
  CANDIDATE_STAGES,
  EMPLOYMENT_TYPES,
  INTERVIEW_OUTCOMES,
  type ActivityView,
  type BranchView,
  type CandidateFieldView,
  type PrivacyNoticesView,
  type CandidateView,
  type InterviewView,
  type JobView,
  type StageHistoryView,
} from '@convoy/contracts';
import { CallStatusSelect } from '@/components/call-status';
import { CALL_LABEL } from '@/lib/call-labels';
import { interviewFields } from '../../interview-fields';
import { CustomTab } from '../../../employees/[id]/custom-tab';
import { can, load, loadOr404, options, today, type PageProps } from '@/lib/data';
import {
  Avatar,
  ActionButton,
  ActionForm,
  Callout,
  Card,
  Details,
  Empty,
  KV,
  Page,
  Pill,
  Table,
  Tabs,
  dash,
  fmtDate,
  fmtDateTime,
  humanize,
  inr,
  type FieldSpec,
  NoAccess,
} from '@/components/ui';

export const metadata = { title: 'Candidate' };
const TABS: Array<[string, string]> = [
  ['overview', 'Overview'],
  ['interviews', 'Interviews'],
  ['activity', 'Calls & notes'],
  ['history', 'Stage history'],
  ['custom', 'Custom fields'],
];

export default async function CandidatePage({ params, searchParams }: PageProps<{ id: string }>) {
  const { id } = await params;
  const sp = await searchParams;
  const c = await loadOr404<CandidateView>(`/candidates/${id}`);
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : 'overview';
  const base = `/recruitment/candidates/${id}`;
  const back = `${base}?tab=${tab}`;
  return (
    <Page
      title={`${c.firstName} ${c.lastName ?? ''}`.trim()}
      sub={`${c.candidateCode}${c.roleTitle ? ` · ${c.roleTitle}` : ''}`}
      sp={sp}
      back={{ href: '/recruitment?tab=calling', label: 'Workspace' }}
      lead={<Avatar name={`${c.firstName} ${c.lastName ?? ''}`} size="lg" />}
      actions={
        <div className="row">
          {!c.archived && (await can('candidate.update')) && (
            <CallStatusSelect
              candidateId={c.id}
              value={c.callStatus}
              back={back}
              label={c.firstName}
            />
          )}
          <Pill tone={c.archived ? 'bad' : 'info'}>
            {c.archived ? 'Archived' : humanize(c.stage)}
          </Pill>
        </div>
      }
    >
      <Tabs base={base} current={tab} items={TABS} />
      {tab === 'overview' && <Overview c={c} back={back} />}
      {tab === 'interviews' && <Interviews c={c} back={back} />}
      {tab === 'activity' && <Activity c={c} back={back} />}
      {tab === 'history' && <History c={c} />}
      {tab === 'custom' && <CustomTab kind="candidates" id={id} back={back} />}
    </Page>
  );
}

async function Overview({ c, back }: { c: CandidateView; back: string }) {
  const [update, stage, salary, convert, deleteOk, purgeOk] = await Promise.all([
    can('candidate.update'),
    can('candidate.change_stage'),
    can('candidate.read_salary'),
    can('candidate.convert'),
    can('candidate.archive'),
    can('candidate.purge'),
  ]);
  const branches = convert ? ((await load<BranchView[]>('/branches')) ?? []) : [];
  const job = c.jobRequirementId
    ? await load<JobView>(`/job-requirements/${c.jobRequirementId}`)
    : null;
  const p = `/candidates/${c.id}`;
  // The calling sheet as the company set it up: its own field names, what must be filled, and what it stopped using.
  const sheet = new Map(
    ((await load<CandidateFieldView[]>('/candidate-fields')) ?? []).map((f) => [f.key, f]),
  );
  const L = (key: string, builtIn: string) => sheet.get(key)?.label ?? builtIn;
  const on = (key: string) => sheet.get(key)?.visible ?? true;
  const must = (key: string) => sheet.get(key)?.required ?? false;
  const notice = (await load<PrivacyNoticesView>('/privacy-notices'))?.candidateNotice ?? null;
  return (
    <>
      <Card title="Details" wide>
        <KV
          items={[
            ...(
              [
                ['email', L('email', 'Email'), dash(c.email), c.email],
                ['phone', L('phone', 'Phone'), dash(c.phone), c.phone],
                ['city', L('city', 'Location'), dash(c.city), c.city],
                ['source', L('source', 'Source'), dash(c.source), c.source],
                ['roleTitle', L('roleTitle', 'Profile / role'), dash(c.roleTitle), c.roleTitle],
                [
                  'skills',
                  L('skills', 'Skills'),
                  c.skills.join(', ') || '—',
                  c.skills.length ? c.skills : null,
                ],
                [
                  'languages',
                  L('languages', 'Languages'),
                  c.languages.join(', ') || '—',
                  c.languages.length ? c.languages : null,
                ],
                [
                  'qualification',
                  L('qualification', 'Qualification'),
                  dash(c.qualification),
                  c.qualification,
                ],
                [
                  'totalExperienceMonths',
                  L('totalExperienceMonths', 'Experience'),
                  c.totalExperienceMonths === null
                    ? '—'
                    : `${Math.floor(c.totalExperienceMonths / 12)}y ${c.totalExperienceMonths % 12}m`,
                  c.totalExperienceMonths,
                ],
                [
                  'noticePeriodDays',
                  L('noticePeriodDays', 'Notice period'),
                  c.noticePeriodDays === null ? '—' : `${c.noticePeriodDays} days`,
                  c.noticePeriodDays,
                ],
              ] as Array<[string, string, string, unknown]>
            )
              .filter(([k, , , v]) => on(k) || (v !== null && v !== undefined && v !== ''))
              .map(([, label, shown]) => [label, shown] as [string, string]),
            [
              'Last call',
              c.lastCalledAt
                ? `${CALL_LABEL[c.callStatus]}, ${fmtDateTime(c.lastCalledAt)}`
                : 'Not called yet',
            ],
            [
              L('jobRequirementId', 'Job description'),
              job ? (
                <a key="j" href={`/recruitment/jobs/${job.id}`}>
                  {job.title}
                </a>
              ) : (
                '—'
              ),
            ],
            [
              L('nextFollowUpAt', 'Next follow-up'),
              c.nextFollowUpAt ? fmtDateTime(c.nextFollowUpAt) : '—',
            ],
            ['Tags', c.tags.join(', ') || '—'],
            ...(notice || c.consentAt
              ? [
                  [
                    'Consent',
                    c.consentAt ? `Recorded ${fmtDateTime(c.consentAt)}` : 'Not recorded yet',
                  ] as [string, string],
                ]
              : []),
            ...(c.currentCtc !== undefined
              ? [
                  ['Current CTC (yearly)', c.currentCtc ? inr(c.currentCtc) : '—'] as [
                    string,
                    string,
                  ],
                  ['Expected CTC (yearly)', c.expectedCtc ? inr(c.expectedCtc) : '—'] as [
                    string,
                    string,
                  ],
                ]
              : []),
            ...(c.closureReason ? [['Closed because', c.closureReason] as [string, string]] : []),
            ...(c.leftOn
              ? [
                  [
                    'Left the placement',
                    `${fmtDate(c.leftOn)}${c.leftReason ? `: ${c.leftReason}` : ''}`,
                  ] as [string, string],
                ]
              : []),
          ]}
        />
        {c.convertedEmployeeId && (
          <p>
            <a href={`/employees/${c.convertedEmployeeId}`}>Open the employee record →</a>
          </p>
        )}
      </Card>
      {c.stage === 'joined' && !c.leftOn && stage && (
        <Card
          title="Left the placement"
          desc="Record it if this person left after joining. An incentive for this placement that is still waiting for its eligibility date is cancelled, and the recruiter is told. An incentive already eligible, approved or paid is not touched."
        >
          <Details summary="This person has left">
            <ActionForm
              path={`${p}/placement-ended`}
              back={back}
              ok="Recorded. Incentives still waiting for their date were cancelled."
              button="Record"
              tone="danger"
              fields={[
                {
                  name: 'd:leftOn',
                  label: 'Last day',
                  kind: 'date',
                  required: true,
                  value: today(),
                  max: today(),
                },
                {
                  name: 's:reason',
                  label: 'Why',
                  required: true,
                  maxLength: 300,
                  placeholder: 'For example: resigned in the first month',
                },
              ]}
            />
          </Details>
        </Card>
      )}
      {notice && !c.consentAt && !c.archived && update && (
        <Card
          title="Consent"
          desc="Tell the candidate this, then record that they agreed. It is recorded once, with your name and the time."
        >
          <Callout tone="plain">{notice}</Callout>
          <ActionButton
            path={`${p}/consent`}
            back={back}
            ok="Consent recorded"
            button="The candidate was told and agreed"
          />
        </Card>
      )}
      {stage && !c.archived && !c.convertedEmployeeId && (
        <Card title="Move to a stage">
          <ActionForm
            path={`${p}/stage`}
            back={back}
            ok="Stage changed"
            button="Move"
            fields={[
              {
                name: 's:stage',
                label: 'Stage',
                kind: 'select',
                required: true,
                value: c.stage,
                options: CANDIDATE_STAGES.filter(
                  (s) => s !== 'joined' || (c.clientId && c.stage === 'selected_offer'),
                ).map((s) => [s, s === 'joined' ? 'Joined the client' : humanize(s)]),
              },
              {
                name: 's:reason',
                label: 'Reason',
                hint: 'Needed for rejected, withdrawn, on hold, or moving back a step.',
              },
            ]}
          />
          <p className="muted">
            {c.clientId
              ? 'When a selected candidate starts work at the client, move them to “Joined the client”. That counts as your closure for the month.'
              : 'A candidate hired into your own company joins by being converted to an employee below.'}
          </p>
        </Card>
      )}
      {update && !c.archived && (
        <div id="edit">
          <Card title="Edit">
            <ActionForm
              method="PATCH"
              path={p}
              back={back}
              ok="Candidate updated"
              button="Save"
              values={{ 'n:version': String(c.version) }}
              fields={[
                ...(
                  [
                    [
                      'firstName',
                      {
                        name: 's:firstName',
                        label: L('firstName', 'First name'),
                        value: c.firstName,
                        required: true,
                      },
                    ],
                    [
                      'lastName',
                      {
                        name: 's:lastName',
                        label: L('lastName', 'Last name'),
                        value: c.lastName ?? '',
                      },
                    ],
                    [
                      'email',
                      {
                        name: 'z:email',
                        label: L('email', 'Email'),
                        kind: 'email',
                        value: c.email ?? '',
                      },
                    ],
                    [
                      'phone',
                      {
                        name: 'z:phone',
                        label: L('phone', 'Phone'),
                        kind: 'tel',
                        value: c.phone ?? '',
                      },
                    ],
                    ['city', { name: 's:city', label: L('city', 'Location'), value: c.city ?? '' }],
                    [
                      'roleTitle',
                      {
                        name: 's:roleTitle',
                        label: L('roleTitle', 'Profile / role'),
                        value: c.roleTitle ?? '',
                      },
                    ],
                    [
                      'skills',
                      {
                        name: 'l:skills',
                        label: L('skills', 'Skills'),
                        value: c.skills.join(', '),
                        hint: 'Separate with commas.',
                      },
                    ],
                    [
                      'languages',
                      {
                        name: 'l:languages',
                        label: L('languages', 'Languages'),
                        value: c.languages.join(', '),
                        hint: 'Separate with commas.',
                      },
                    ],
                    [
                      'qualification',
                      {
                        name: 's:qualification',
                        label: L('qualification', 'Qualification'),
                        value: c.qualification ?? '',
                      },
                    ],
                    [
                      'noticePeriodDays',
                      {
                        name: 'n:noticePeriodDays',
                        label: `${L('noticePeriodDays', 'Notice period')} (days)`,
                        kind: 'number',
                        value: c.noticePeriodDays,
                      },
                    ],
                  ] as Array<[string, FieldSpec]>
                )
                  .filter(([k]) => on(k))
                  .map(([k, f]) => ({ ...f, required: f.required || must(k) })),
                {
                  name: 'd:availableFrom',
                  label: 'Available from',
                  kind: 'date',
                  value: c.availableFrom,
                },
              ]}
            />
          </Card>
        </div>
      )}
      {salary && !update && (
        <Card title="Compensation (yearly ₹)">
          <KV
            items={[
              ['Current CTC', c.currentCtc ? inr(c.currentCtc) : '—'],
              ['Expected CTC', c.expectedCtc ? inr(c.expectedCtc) : '—'],
            ]}
          />
        </Card>
      )}
      {salary && update && !c.archived && (
        <Card title="Compensation (yearly ₹)">
          <ActionForm
            method="PUT"
            path={`${p}/compensation`}
            back={back}
            ok="Compensation saved"
            button="Save"
            fields={[
              {
                name: 'z:currentCtc',
                label: 'Current CTC',
                value: c.currentCtc ?? '',
                hint: 'e.g. 600000.00',
              },
              { name: 'z:expectedCtc', label: 'Expected CTC', value: c.expectedCtc ?? '' },
            ]}
          />
        </Card>
      )}
      {convert && c.stage === 'selected_offer' && !c.convertedEmployeeId && !c.archived && (
        <Card title="Convert to employee">
          <ActionForm
            path={`${p}/convert`}
            back={back}
            then="/employees/{id}"
            ok="Employee created from candidate"
            button="Convert"
            confirm="Create an employee record from this candidate?"
            fields={[
              {
                name: 's:branchId',
                label: 'Branch',
                kind: 'select',
                required: true,
                options: options(
                  branches,
                  (b) => b.id,
                  (b) => b.name,
                ),
              },
              {
                name: 's:employmentType',
                label: 'Employment type',
                kind: 'select',
                required: true,
                value: 'full_time',
                options: EMPLOYMENT_TYPES.map((t) => [t, humanize(t)]),
              },
              {
                name: 'd:joinedAt',
                label: 'Joining date',
                kind: 'date',
                required: true,
                value: today(),
              },
              { name: 's:workEmail', label: 'Work email', kind: 'email' },
            ]}
          />
        </Card>
      )}
      {!c.archived && deleteOk && !c.convertedEmployeeId && (
        <div id="archive">
          <Card
            title="Delete"
            desc="The candidate disappears from every list and report. Only an administrator can bring them back, or remove them for good."
          >
            <ActionButton
              path={`${p}/archive`}
              back={back}
              then="/recruitment"
              ok="Candidate deleted"
              button="Delete candidate"
              tone="danger"
              confirm="Delete this candidate? They will disappear from every list."
            />
          </Card>
        </div>
      )}
      {c.archived && purgeOk && (
        <>
          <div id="archive">
            <Card title="Restore" desc="Put the candidate back on the calling sheet.">
              <ActionButton
                path={`${p}/restore`}
                back={back}
                ok="Candidate restored"
                button="Restore candidate"
              />
            </Card>
          </div>
          <div id="erase">
            <Card
              title="Delete for good"
              desc="Removes the candidate and everything attached to them: notes, calls, interviews, documents and history. This cannot be undone."
              tone="danger"
            >
              <ActionButton
                path={`${p}/erase`}
                back={back}
                then="/recruitment?tab=calling&archived=1"
                ok="Candidate deleted for good"
                button="Delete for good"
                tone="danger"
                confirm="Delete this candidate for good? This cannot be undone."
              />
            </Card>
          </div>
        </>
      )}
    </>
  );
}

async function Interviews({ c, back }: { c: CandidateView; back: string }) {
  const rows = await load<InterviewView[]>('/interviews', { candidateId: c.id });
  if (rows === null) return <NoAccess what="interviews" />;
  const update = await can('candidate.update');
  const closed = c.archived || ['joined', 'rejected', 'withdrawn'].includes(c.stage);
  return (
    <>
      <Card wide desc="Times are India time.">
        <Table
          rows={rows}
          cols={[
            { h: 'When', c: (i) => fmtDateTime(i.scheduledAt) },
            { h: 'Round', c: (i) => i.roundName },
            {
              h: 'Where',
              c: (i) => (
                <>
                  {humanize(i.mode)}
                  {i.location ? (
                    <>
                      {' '}
                      ·{' '}
                      {/^https?:\/\//.test(i.location) ? (
                        <a href={i.location} target="_blank" rel="noreferrer noopener">
                          join link
                        </a>
                      ) : (
                        i.location
                      )}
                    </>
                  ) : null}
                </>
              ),
            },
            { h: 'Interviewer', c: (i) => i.interviewer ?? '—' },
            {
              h: 'Result',
              c: (i) => (
                <div className="stack">
                  <Pill
                    tone={
                      i.outcome === 'selected' ? 'ok' : i.outcome === 'rejected' ? 'bad' : undefined
                    }
                  >
                    {i.outcome ? humanize(i.outcome) : humanize(i.status)}
                  </Pill>
                  {i.feedback && <span className="muted">{i.feedback}</span>}
                </div>
              ),
            },
            {
              h: '',
              c: (i) =>
                update &&
                i.status === 'scheduled' && (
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
                ),
            },
          ]}
          empty={
            <Empty icon="calendar" title="No interviews yet">
              {update && !closed ? 'Schedule the first one below.' : ''}
            </Empty>
          }
        />
      </Card>
      {update && !closed && (
        <Card
          title="Schedule an interview"
          desc="If the candidate is earlier in the pipeline they move to the Interview stage."
        >
          <ActionForm
            path={`/candidates/${c.id}/interviews`}
            back={back}
            ok="Interview scheduled"
            button="Schedule"
            fields={interviewFields()}
          />
        </Card>
      )}
    </>
  );
}

async function Activity({ c, back }: { c: CandidateView; back: string }) {
  const rows = await load<ActivityView[]>(`/candidates/${c.id}/activities`);
  const [update, correct] = await Promise.all([
    can('candidate.update'),
    can('candidate.correct_call'),
  ]);
  const local = (iso: string) =>
    new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 16);
  if (rows === null) return <NoAccess what="this section" />;
  return (
    <>
      <Card wide>
        <Table
          rows={rows}
          cols={[
            {
              h: 'When',
              c: (a) => (
                <>
                  {fmtDateTime(a.createdAt)}
                  {a.timeCorrected && (
                    <>
                      {' '}
                      <Pill tone="info">time corrected</Pill>
                    </>
                  )}
                </>
              ),
            },
            { h: 'Type', c: (a) => humanize(a.type) },
            { h: 'Note', c: (a) => a.body },
            {
              h: 'Follow-up',
              c: (a) =>
                a.dueAt ? (
                  <>
                    {fmtDateTime(a.dueAt)}{' '}
                    {a.completedAt ? <Pill tone="ok">done</Pill> : <Pill tone="warn">open</Pill>}
                  </>
                ) : (
                  ''
                ),
            },
            {
              h: '',
              c: (a) =>
                update &&
                a.type === 'follow_up' &&
                !a.completedAt && (
                  <ActionButton
                    path={`/candidate-activities/${a.id}/complete`}
                    back={back}
                    ok="Follow-up completed"
                    button="Complete"
                  />
                ),
            },
            ...(correct && !c.archived
              ? [
                  {
                    h: '',
                    c: (a: ActivityView) =>
                      a.type === 'call' && (
                        <Details summary="Correct the time">
                          <ActionForm
                            path={`/candidate-activities/${a.id}/correct-time`}
                            back={back}
                            ok="Call time corrected"
                            button="Save"
                            fields={[
                              {
                                name: 't:at',
                                label: 'When the call really happened',
                                kind: 'datetime-local',
                                required: true,
                                value: local(a.createdAt),
                                hint: 'India time. Not in the future.',
                              },
                              {
                                name: 's:reason',
                                label: 'Why is it being corrected?',
                                required: true,
                                maxLength: 300,
                                hint: 'The time the system recorded is kept, and the change is on the audit log.',
                              },
                            ]}
                          />
                        </Details>
                      ),
                  },
                ]
              : []),
          ]}
          empty="No activity yet."
        />
      </Card>
      {update && !c.archived && (
        <Card title="Log activity">
          <ActionForm
            path={`/candidates/${c.id}/activities`}
            back={back}
            ok="Activity added"
            button="Add"
            fields={[
              {
                name: 's:type',
                label: 'Type',
                kind: 'select',
                required: true,
                value: 'note',
                options: ACTIVITY_TYPES.map((t) => [t, humanize(t)]),
              },
              { name: 's:body', label: 'Note', kind: 'textarea', required: true },
              {
                name: 't:dueAt',
                label: 'Follow-up time (follow-ups only)',
                kind: 'datetime-local',
              },
            ]}
          />
        </Card>
      )}
    </>
  );
}

async function History({ c }: { c: CandidateView }) {
  const rows = await load<StageHistoryView[]>(`/candidates/${c.id}/history`);
  if (rows === null) return <NoAccess what="this section" />;
  return (
    <Card wide>
      <Table
        rows={rows}
        cols={[
          { h: 'When', c: (h) => fmtDateTime(h.changedAt) },
          { h: 'From', c: (h) => (h.fromStage ? humanize(h.fromStage) : '—') },
          { h: 'To', c: (h) => humanize(h.toStage) },
          { h: 'Reason', c: (h) => h.reason ?? '' },
        ]}
        empty="No changes yet."
      />
    </Card>
  );
}
