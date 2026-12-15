import { z } from 'zod';
import { isoDate, money, uuid } from './common';
import { EMPLOYMENT_TYPES } from './employee';

const text = (max: number) => z.string().trim().min(1).max(max);
const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{1,29}$/, 'use 2-30 letters, digits, - or _');
const phone = z.string().trim().regex(/^\+?[0-9][0-9 ()-]{6,19}$/, 'expected a phone number');
const when = z.string().datetime({ offset: true });

// ---- clients & job requirements -------------------------------------------------------------------------------------
const contact = z.object({ name: text(100).optional(), email: z.string().trim().toLowerCase().email().max(200).optional(), phone: phone.optional() }).strict();
export const CLIENT_STATUSES = ['active', 'inactive', 'archived'] as const;
export const createClient = z.object({ code, name: text(150), contact: contact.optional() }).strict();
export const updateClient = z.object({ name: text(150).optional(), contact: contact.optional(), status: z.enum(CLIENT_STATUSES).optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');

export const JOB_STATUSES = ['open', 'on_hold', 'filled', 'closed'] as const;
/** How the job statuses read to a recruiter: open = active, on hold, and filled or closed = inactive. */
export const JD_ACTIVITY: Record<(typeof JOB_STATUSES)[number], 'active' | 'on_hold' | 'inactive'> = { open: 'active', on_hold: 'on_hold', filled: 'inactive', closed: 'inactive' };
const skills = z.array(z.string().trim().min(1).max(40)).max(30).transform((t) => [...new Set(t)]);
const jdFields = {
  description: z.string().trim().min(1).max(20000), skills, experienceMinMonths: z.number().int().min(0).max(1200), experienceMaxMonths: z.number().int().min(0).max(1200),
  budget: text(100), qualification: text(300),
  /** The salary on offer as numbers (rupees), for the period given. The free-text budget stays for anything else. */
  salaryMin: money.refine((v) => !v.startsWith('-'), 'cannot be negative'), salaryMax: money.refine((v) => !v.startsWith('-'), 'cannot be negative'), salaryPeriod: z.enum(['month', 'year']),
};
const experienceInOrder = (v: { experienceMinMonths?: number | null; experienceMaxMonths?: number | null }) =>
  v.experienceMinMonths == null || v.experienceMaxMonths == null || v.experienceMaxMonths >= v.experienceMinMonths;
export const createJob = z.object({
  code, title: text(150), clientId: uuid.optional(), location: text(100).optional(), openings: z.number().int().min(1).max(1000).default(1), ownerUserId: uuid.optional(),
  description: jdFields.description.optional(), skills: jdFields.skills.optional(), experienceMinMonths: jdFields.experienceMinMonths.optional(),
  experienceMaxMonths: jdFields.experienceMaxMonths.optional(), budget: jdFields.budget.optional(), qualification: jdFields.qualification.optional(),
  salaryMin: jdFields.salaryMin.optional(), salaryMax: jdFields.salaryMax.optional(), salaryPeriod: jdFields.salaryPeriod.optional(),
}).strict().refine(experienceInOrder, { message: 'maximum experience cannot be below the minimum', path: ['experienceMaxMonths'] });
export const updateJob = z.object({
  title: text(150).optional(), location: text(100).nullable().optional(), openings: z.number().int().min(1).max(1000).optional(),
  ownerUserId: uuid.nullable().optional(), status: z.enum(JOB_STATUSES).optional(),
  description: jdFields.description.nullable().optional(), skills: jdFields.skills.optional(), experienceMinMonths: jdFields.experienceMinMonths.nullable().optional(),
  experienceMaxMonths: jdFields.experienceMaxMonths.nullable().optional(), budget: jdFields.budget.nullable().optional(),
  qualification: jdFields.qualification.nullable().optional(),
  salaryMin: jdFields.salaryMin.nullable().optional(), salaryMax: jdFields.salaryMax.nullable().optional(), salaryPeriod: jdFields.salaryPeriod.optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'nothing to update').refine(experienceInOrder, { message: 'maximum experience cannot be below the minimum', path: ['experienceMaxMonths'] });

// ---- daily calling --------------------------------------------------------------------------------------------------
/** The outcome of the last call to a candidate. Separate from the pipeline stage; "interested" puts them in My candidates. */
export const CALL_STATUSES = ['not_called', 'no_answer', 'busy', 'switched_off', 'call_back', 'interested', 'not_interested', 'wrong_number'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];
export const setCallStatus = z.object({ callStatus: z.enum(CALL_STATUSES), note: z.string().trim().max(1000).optional(), callBackAt: when.optional() }).strict()
  .refine((v) => v.callStatus === 'call_back' || !v.callBackAt, { message: 'only a call-back has a time', path: ['callBackAt'] });

// ---- candidates -----------------------------------------------------------------------------------------------------
export const PIPELINE_STAGES = ['lead_new', 'contacted', 'screening', 'submitted_to_client', 'interview', 'selected_offer', 'joined'] as const;
export const CANDIDATE_STAGES = [...PIPELINE_STAGES, 'rejected', 'withdrawn', 'on_hold'] as const;
export type CandidateStage = (typeof CANDIDATE_STAGES)[number];

const months = z.number().int().min(0).max(1200);
const tags = z.array(z.string().trim().toLowerCase().min(1).max(30)).max(20).transform((t) => [...new Set(t)]);
const candidateFields = {
  firstName: text(80), lastName: text(80).optional(),
  email: z.string().trim().toLowerCase().email().max(200).optional(), phone: phone.optional(),
  city: text(80).optional(), source: text(60).optional(),
  clientId: uuid.nullable().optional(), jobRequirementId: uuid.nullable().optional(), roleTitle: text(120).optional(),
  recruiterUserId: uuid.nullable().optional(),
  totalExperienceMonths: months.optional(), relevantExperienceMonths: months.optional(), noticePeriodDays: z.number().int().min(0).max(365).optional(),
  availableFrom: isoDate.optional(), nextFollowUpAt: when.nullable().optional(), tags: tags.optional(),
  skills: skills.optional(), qualification: text(150).optional(),
  /** Languages the candidate speaks, as the recruiter typed them. */
  languages: z.array(z.string().trim().min(1).max(30)).max(15).transform((t) => [...new Set(t)]).optional(),
};
const customKey = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);
/**
 * A new row on the calling sheet. Besides the candidate's details it can carry how the first call went, a note about
 * it and the company's custom fields, so one form saves everything.
 */
export const createCandidate = z.object({
  ...candidateFields, currentCtc: money.optional(), expectedCtc: money.optional(),
  callStatus: z.enum(CALL_STATUSES).optional(), note: z.string().trim().max(1000).optional(), custom: z.record(customKey, z.unknown()).optional(),
  /** The recruiter told the candidate the company's notice about their details, and the candidate agreed. */
  consentGiven: z.boolean().optional(),
}).strict()
  .refine((v) => v.email || v.phone, { message: 'an email or a phone number is required', path: ['email'] })
  .refine((v) => v.relevantExperienceMonths === undefined || v.totalExperienceMonths === undefined || v.relevantExperienceMonths <= v.totalExperienceMonths,
    { message: 'relevant experience cannot exceed total experience', path: ['relevantExperienceMonths'] });
export const updateCandidate = z.object(candidateFields).partial().extend({
  email: candidateFields.email.nullable().optional(), phone: candidateFields.phone.nullable().optional(),
  version: z.number().int().min(1),
}).strict().refine((v) => Object.keys(v).length > 1, 'nothing to update');
export const setCandidateCompensation = z.object({ currentCtc: money.nullable(), expectedCtc: money.nullable() }).strict();
export const changeStage = z.object({ stage: z.enum(CANDIDATE_STAGES), reason: text(500).optional() }).strict();
export const convertCandidate = z.object({
  branchId: uuid, employmentType: z.enum(EMPLOYMENT_TYPES).default('full_time'), joinedAt: isoDate,
  departmentId: uuid.optional(), designationId: uuid.optional(), managerId: uuid.optional(), workEmail: z.string().trim().toLowerCase().email().max(200).optional(),
}).strict();
/**
 * Where a candidate stands, in the four groups the candidates screen shows as tabs. A candidate is in at most one:
 * interested (said yes on a call, not yet moved on), in process (screening to interview, or on hold), selected (offer or
 * joined), closed (rejected, withdrawn, or said no on a call). Someone not reached yet is in none of them.
 */
export const CANDIDATE_BUCKETS = ['interested', 'in_process', 'selected', 'closed'] as const;
export type CandidateBucket = (typeof CANDIDATE_BUCKETS)[number];
/** Hand several candidates to one recruiter in one go. */
export const bulkAssignCandidates = z.object({ ids: z.array(uuid).min(1).max(100).transform((t) => [...new Set(t)]), recruiterUserId: uuid }).strict();
export const candidateSummaryQuery = z.object({ mine: z.enum(['true']).optional(), recruiterUserId: uuid.optional() }).strict();
/** The numbers on top of the candidates screen, and the places and profiles that can be filtered on. */
export type CandidateSummary = {
  total: number; thisMonth: number; interested: number; inProcess: number; selected: number; closed: number;
  cities: string[]; roles: string[];
};
export const candidateListQuery = z.object({
  bucket: z.enum(CANDIDATE_BUCKETS).optional(),
  /** Exact place and profile, as offered by the summary; experience in months, both ends included. */
  city: z.string().trim().min(1).max(80).optional(), role: z.string().trim().min(1).max(120).optional(),
  expMin: z.coerce.number().int().min(0).max(720).optional(), expMax: z.coerce.number().int().min(0).max(720).optional(),
  /** Include the latest remark (the newest note, or the note written with the last call). */
  withRemark: z.enum(['true']).optional(),
  /** A numbered page (1 is the first) instead of a cursor. The answer then carries the total that matches. */
  page: z.coerce.number().int().min(1).max(100000).optional(),
  q: z.string().trim().max(100).optional(), stage: z.enum(CANDIDATE_STAGES).optional(), clientId: uuid.optional(), jobRequirementId: uuid.optional(),
  recruiterUserId: uuid.optional(), followUpDue: z.enum(['true']).optional(), archived: z.enum(['true']).optional(),
  /** Only candidates whose recruiter is the caller. */
  mine: z.enum(['true']).optional(), callStatus: z.enum(CALL_STATUSES).optional(),
  /** My candidates: marked interested on a call, or already past first contact in the pipeline. */
  pipeline: z.enum(['true']).optional(),
  /** Narrow to one answer of a custom field the company made filterable. Both are needed. */
  cfKey: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/).optional(), cfValue: z.string().trim().min(1).max(100).optional(),
  /** Include custom-field values (the caller may see) for the extra columns of the calling sheet. */
  withCustom: z.enum(['true']).optional(),
  /** Called (or, if never called, added) on these days, in the company's time zone. */
  calledFrom: isoDate.optional(), calledTo: isoDate.optional(),
  /** Follow-up due today, or already overdue. */
  followUp: z.enum(['today', 'overdue']).optional(),
  cursor: z.string().max(512).optional(), limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict();

export const ACTIVITY_TYPES = ['note', 'call', 'email', 'meeting', 'follow_up'] as const;
export const addActivity = z.object({ type: z.enum(ACTIVITY_TYPES), body: text(2000), dueAt: when.optional() }).strict()
  .refine((v) => v.type === 'follow_up' ? !!v.dueAt : !v.dueAt, { message: 'only follow-ups have a due time, and they need one', path: ['dueAt'] });

export type ClientView = { id: string; code: string; name: string; contact: Record<string, unknown>; status: string };
export type JobView = {
  id: string; code: string; title: string; clientId: string | null; location: string | null; openings: number; filled: number; status: string; ownerUserId: string | null; openedAt: string; closedAt: string | null;
  description: string | null; skills: string[]; experienceMinMonths: number | null; experienceMaxMonths: number | null; budget: string | null; activeCandidates: number;
  qualification: string | null;
  salaryMin: string | null; salaryMax: string | null; salaryPeriod: 'month' | 'year' | null;
};
export type CandidateView = {
  /** A placed person who has since left, and why. */
  leftOn: string | null; leftReason: string | null;
  /** When it was recorded that the candidate was told the company's notice and agreed. */
  consentAt: string | null;
  id: string; candidateCode: string; firstName: string; lastName: string | null; email: string | null; phone: string | null; city: string | null; source: string | null;
  clientId: string | null; jobRequirementId: string | null; roleTitle: string | null; recruiterUserId: string | null;
  totalExperienceMonths: number | null; relevantExperienceMonths: number | null; noticePeriodDays: number | null; availableFrom: string | null;
  stage: CandidateStage; nextFollowUpAt: string | null; closureReason: string | null; tags: string[]; convertedEmployeeId: string | null; archived: boolean; version: number;
  callStatus: CallStatus; lastCalledAt: string | null; updatedAt: string; /** Left out for someone without candidate.read_added_date. */ createdAt?: string;
  skills: string[]; qualification: string | null; languages: string[];
  custom?: Record<string, unknown>;
  /** The newest note about the candidate. Only present when the list was asked for it. */
  remark?: string | null;
  currentCtc?: string | null; expectedCtc?: string | null;
};
/** The clients and job descriptions the caller attached candidates to most recently, newest first: offered as defaults on the entry form. */
export type CandidateSuggestions = { clients: Array<{ id: string; name: string; uses: number }>; jobs: Array<{ id: string; title: string; code: string; clientId: string | null; uses: number }> };

// ---- the calling sheet's fields, as the company has shaped them ---------------------------------------------------------
/** Built-in fields of the calling sheet, in their built-in order, with the label people see until the company renames it. */
export const CANDIDATE_FIELDS = [
  { key: 'firstName', label: 'First name', locked: true }, { key: 'lastName', label: 'Last name' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' },
  { key: 'city', label: 'Location' }, { key: 'roleTitle', label: 'Profile / role' }, { key: 'skills', label: 'Skills' }, { key: 'languages', label: 'Languages' }, { key: 'qualification', label: 'Qualification' },
  { key: 'totalExperienceMonths', label: 'Experience' }, { key: 'noticePeriodDays', label: 'Notice period' }, { key: 'currentCtc', label: 'Current CTC' }, { key: 'expectedCtc', label: 'Expected CTC' },
  { key: 'clientId', label: 'Client' }, { key: 'jobRequirementId', label: 'Job description' }, { key: 'source', label: 'Source' },
  { key: 'callStatus', label: 'Call status' }, { key: 'note', label: 'Notes' }, { key: 'nextFollowUpAt', label: 'Follow-up' },
] as const satisfies ReadonlyArray<{ key: string; label: string; locked?: boolean }>;
export type CandidateFieldKey = (typeof CANDIDATE_FIELDS)[number]['key'];
export const setCandidateField = z.object({
  /** Empty (null) goes back to the built-in label. A custom field is renamed on the custom field itself. */
  label: text(60).nullable().optional(), visible: z.boolean().optional(), required: z.boolean().optional(), position: z.number().int().min(0).max(999).nullable().optional(),
  /** A column of the Daily calling table by default, and of My candidates. */
  inTable: z.boolean().optional(), inPipeline: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type CandidateFieldView = {
  /** Stable: a built-in key such as "roleTitle", or "cf:<key>" for a custom field. Renaming the label never changes it. */
  key: string; label: string; defaultLabel: string; custom: boolean;
  /** For a custom field: what kind of answer it takes and its choices. */
  valueType: string | null; options: string[];
  visible: boolean; required: boolean; position: number; locked: boolean;
  /** Shown as a column of the Daily calling table unless a person chose their own columns; and as a column of My candidates. */
  inTable: boolean; inPipeline: boolean;
  /** Fields with no place in a table (a note is kept on the candidate's timeline). */
  column: boolean;
};
/** Columns each table starts with until the company chooses its own. */
export const CALLING_TABLE_DEFAULT: readonly string[] = ['phone', 'city', 'languages', 'roleTitle', 'totalExperienceMonths', 'currentCtc', 'expectedCtc', 'noticePeriodDays', 'callStatus'];
export const PIPELINE_TABLE_DEFAULT: readonly string[] = ['jobRequirementId', 'clientId', 'callStatus', 'nextFollowUpAt'];
/** Fields that are part of the entry form only. */
export const FORM_ONLY_FIELDS: readonly string[] = ['firstName', 'lastName', 'note'];

export type StageHistoryView = { id: string; fromStage: string | null; toStage: string; reason: string | null; actorUserId: string | null; changedAt: string };
/** Correcting when a logged call really happened. Never in the future; always with a reason. */
export const correctCallTime = z.object({ at: when, reason: text(300) }).strict();
export type ActivityView = { /** The time of this call was corrected by an authorised person. */ timeCorrected: boolean; id: string; type: string; body: string; dueAt: string | null; completedAt: string | null; createdBy: string | null; createdAt: string };

// ---- interviews -----------------------------------------------------------------------------------------------------
export const INTERVIEW_MODES = ['video', 'phone', 'in_person'] as const;
export const INTERVIEW_STATUSES = ['scheduled', 'completed', 'cancelled', 'no_show'] as const;
export const INTERVIEW_OUTCOMES = ['selected', 'rejected', 'on_hold', 'next_round'] as const;
export const scheduleInterview = z.object({
  roundName: text(80), scheduledAt: when, durationMinutes: z.number().int().min(5).max(600).default(60), mode: z.enum(INTERVIEW_MODES).default('video'),
  location: text(500).optional(), interviewer: text(200).optional(), jobRequirementId: uuid.optional(),
}).strict();
/** Scheduling from a list, where the candidate is picked in the form rather than taken from the address. */
export const scheduleInterviewFor = scheduleInterview.extend({ candidateId: uuid });
export const updateInterview = z.object({
  roundName: text(80).optional(), scheduledAt: when.optional(), durationMinutes: z.number().int().min(5).max(600).optional(), mode: z.enum(INTERVIEW_MODES).optional(),
  location: text(500).nullable().optional(), interviewer: text(200).nullable().optional(),
  status: z.enum(INTERVIEW_STATUSES).optional(), outcome: z.enum(INTERVIEW_OUTCOMES).nullable().optional(), feedback: z.string().trim().max(4000).nullable().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'nothing to update')
  .refine((v) => !v.outcome || v.status === undefined || v.status === 'completed', { message: 'only a completed interview has an outcome', path: ['outcome'] });
export const interviewListQuery = z.object({
  from: when.optional(), to: when.optional(), mine: z.enum(['true']).optional(), status: z.enum(INTERVIEW_STATUSES).optional(), candidateId: uuid.optional(),
}).strict();
export type InterviewView = {
  id: string; candidateId: string; candidateName: string; candidateCode: string; jobRequirementId: string | null; jobTitle: string | null; clientName: string | null;
  recruiterUserId: string | null; roundName: string; scheduledAt: string; durationMinutes: number; mode: string; location: string | null; interviewer: string | null;
  status: string; outcome: string | null; feedback: string | null;
};

// ---- placements, targets and earnings -------------------------------------------------------------------------------
export const PERIODS = ['month', 'quarter', 'half_year', 'year'] as const;
export type Period = (typeof PERIODS)[number];
export const performanceQuery = z.object({ period: z.enum(PERIODS).default('month'), userId: uuid.optional(), on: isoDate.optional() }).strict();
export type PlacementView = {
  candidateId: string; candidateCode: string; candidateName: string; roleTitle: string | null; jobRequirementId: string | null; jobTitle: string | null;
  clientName: string | null; recruiterUserId: string | null; joinedOn: string; convertedEmployeeId: string | null;
  /** Always "joined" today; kept as a field so a later "left within the guarantee period" can be shown without a new column. */
  finalStatus: string;
  /** When an incentive for this placement becomes eligible, and where the recorded incentive (if any) stands. */
  incentiveEligibleOn: string; incentiveStatus: EarningStatus | null;
};
export type PerformanceView = {
  userId: string; period: Period; from: string; to: string;
  /** Joined in the period. */ closures: number;
  /** Selected or offered, not joined yet (right now). */ pendingClosures: number;
  /** Submitted to the client or interviewing (right now). */ pendingSelection: number;
  target: number | null; achievementPercent: number | null;
  months: Array<{ month: string; target: number | null; closures: number }>;
  /** Closures still needed to reach the target (never below zero). Null when no target is set. */
  remaining: number | null;
  /** Approved or paid in the period, by kind. Pending and eligible money is never counted here. */
  earnings: { incentive: string; bonus: string; reward: string; currency: string };
  /** The same period by kind and by where each entry stands. Void entries are left out. */
  earningsByStatus: Array<{ kind: EarningKind; pending: string; eligible: string; approved: string; paid: string }>;
};
export const setTarget = z.object({ userId: uuid, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'expected YYYY-MM'), targetClosures: z.number().int().min(0).max(10000) }).strict();
export type TargetView = { userId: string; month: string; targetClosures: number; setBy: string | null; updatedAt: string };
export const EARNING_KINDS = ['incentive', 'bonus', 'reward'] as const;
export type EarningKind = (typeof EARNING_KINDS)[number];
/**
 * Where an entry stands. pending: recorded, its eligibility date has not come; eligible: the date has come, waiting
 * for approval; approved: the company has confirmed it; paid: the company has said it was paid; void: a mistake.
 */
export const EARNING_STATUSES = ['pending', 'eligible', 'approved', 'paid', 'void'] as const;
export type EarningStatus = (typeof EARNING_STATUSES)[number];
/** Days after a candidate joins before their incentive is eligible, unless the company has set another number. */
export const INCENTIVE_ELIGIBILITY_DAYS = 90;
export const recordEarning = z.object({
  userId: uuid, kind: z.enum(EARNING_KINDS), amount: money.refine((v) => !v.startsWith('-') && /[1-9]/.test(v), 'must be more than zero'), earnedOn: isoDate, title: text(150), note: z.string().trim().max(1000).optional(),
  /** The placement this is for. An incentive for a placement becomes eligible a set number of days after the joining date. */
  candidateId: uuid.optional(),
  /** Overrides the eligibility date. A date in the future keeps the entry pending until then. */
  eligibleOn: isoDate.optional(),
}).strict();
export const payEarning = z.object({ paidOn: isoDate }).strict();
/** The company's own incentive rule: how many days after joining a placement incentive becomes eligible. */
export const INCENTIVE_APPLIES_TO = ['client', 'in_house', 'both'] as const;
/** A policy is written as a draft, made active, and retired when it ends. Only an active policy records anything. */
export const RULE_STATUSES = ['draft', 'active', 'retired'] as const;
export type RuleStatus = (typeof RULE_STATUSES)[number];
/** What the saved policy would have done over the last `days` days: how many closures it covers and what they add up to. */
export type IncentivePreview = { days: number; closures: number; total: string };
export const setIncentiveRules = z.object({
  eligibilityDays: z.number().int().min(0).max(730).optional(),
  /** A fixed incentive recorded by itself for every closure from a date onwards. It is still approved by a person. */
  auto: z.object({
    /** `status` says where the policy stands. `enabled` is the older way to say it: true is active, false is a draft. */
    enabled: z.boolean().optional(), status: z.enum(RULE_STATUSES).optional(),
    amount: money.refine((v) => !v.startsWith('-') && /[1-9]/.test(v), 'must be more than zero'), appliesTo: z.enum(INCENTIVE_APPLIES_TO), effectiveFrom: isoDate,
    /** The last joining date covered. Left out or null: until the policy is switched off. */
    effectiveTo: isoDate.nullable().optional(),
  }).strict().refine((v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, { message: 'cannot be before the start date', path: ['effectiveTo'] }).optional(),
}).strict().refine((v) => v.eligibilityDays !== undefined || v.auto !== undefined, 'nothing to update');
export type IncentiveRules = {
  eligibilityDays: number;
  auto: { status: RuleStatus; enabled: boolean; amount: string; appliesTo: (typeof INCENTIVE_APPLIES_TO)[number]; effectiveFrom: string; effectiveTo: string | null } | null;
};
export const voidEarning = z.object({ reason: text(300) }).strict();
export type EarningView = {
  id: string; userId: string; kind: string; amount: string; currency: string; earnedOn: string; title: string; note: string | null; status: EarningStatus; voidReason: string | null; createdAt: string;
  candidateId: string | null; candidateName: string | null; eligibleOn: string | null; approvedAt: string | null; paidOn: string | null;
  /** Typed in by a person, or made by the company's incentive policy when the candidate joined. */
  /** Also: made when a task that carries a bonus was finished, or by a bonus or reward rule. */
  source: 'manual' | 'policy' | 'task' | 'rule';
};

// ---- bonus and reward rules ---------------------------------------------------------------------------------------------
/** "Reach `threshold` closures in a `period` and `amount` is recorded as a bonus or reward." A person still approves it. */
export const saveRewardRule = z.object({
  name: text(100), kind: z.enum(['bonus', 'reward']).default('reward'), period: z.enum(PERIODS), threshold: z.number().int().min(1).max(10000),
  amount: money.refine((v) => !v.startsWith('-') && /[1-9]/.test(v), 'must be more than zero'), effectiveFrom: isoDate, status: z.enum(['draft', 'active']).default('draft'),
}).strict();
/** A draft can be reworded; a live rule can only be retired (its terms stay as people were promised them). */
export const updateRewardRule = z.object({
  name: text(100).optional(), kind: z.enum(['bonus', 'reward']).optional(), period: z.enum(PERIODS).optional(), threshold: z.number().int().min(1).max(10000).optional(),
  amount: money.refine((v) => !v.startsWith('-') && /[1-9]/.test(v), 'must be more than zero').optional(), effectiveFrom: isoDate.optional(), status: z.enum(RULE_STATUSES).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type RewardRuleView = {
  id: string; name: string; kind: 'bonus' | 'reward'; period: Period; threshold: number; amount: string; status: RuleStatus; effectiveFrom: string;
  /** How many recruiters have already reached the number in the period that is running now: what the rule would do if it were live. */
  qualifyNow: number; periodFrom: string; periodTo: string;
};
/** A placed person left. An incentive still waiting for its eligibility date after that day is cancelled. */
export const placementEnded = z.object({ leftOn: isoDate, reason: text(300) }).strict();

// ---- my recruiting report -----------------------------------------------------------------------------------------------
export const recruiterReportQuery = z.object({ period: z.enum(PERIODS).default('month'), userId: uuid.optional(), on: isoDate.optional() }).strict();
/** One recruiter's own numbers, month by month, using the same definitions as the dashboard. */
export type RecruiterReport = {
  userId: string; period: Period; from: string; to: string;
  months: Array<{ month: string; calls: number; interested: number; interviews: number; placements: number; target: number | null; earned: string }>;
  totals: { calls: number; interested: number; interviews: number; placements: number; target: number | null; achievementPercent: number | null; earned: string };
  /** Right now, whatever period is chosen. */
  today: { calls: number; interested: number; followUpsToday: number; followUpsOverdue: number };
};
export type RecruiterView = { userId: string; email: string; name: string };

// ---- my tasks -------------------------------------------------------------------------------------------------------
export const TASK_PRIORITIES = ['low', 'normal', 'high'] as const;
export const createUserTask = z.object({
  title: text(200), notes: z.string().trim().max(2000).optional(), dueAt: when.optional(), priority: z.enum(TASK_PRIORITIES).default('normal'), candidateId: uuid.optional(),
}).strict();
export type MyTaskItem = {
  /** Where the item comes from: your own to-do, a candidate follow-up, an interview, or an onboarding/exit checklist task. */
  source: 'task' | 'follow_up' | 'interview' | 'checklist';
  id: string; title: string; detail: string | null; dueAt: string | null; overdue: boolean; priority: string; href: string | null; done: boolean; completable: boolean;
  /** Who gave you this task, when it is not one you added yourself. Such a task can be finished but not deleted. */
  assignedBy: string | null;
  /** A task given to you that you have said you are working on. */
  inProgress: boolean;
  /** The file you handed in with it, and the bonus it carries, for a task someone gave you. */
  attachmentName?: string | null; bonusAmount?: string | null;
};
/** A task given to someone else. */
export const assignTask = z.object({
  userId: uuid, title: text(200), notes: z.string().trim().max(2000).optional(), dueAt: when.optional(), priority: z.enum(TASK_PRIORITIES).default('normal'),
  /** The candidate the task is about, if any. */
  candidateId: uuid.optional(),
  /** The employee the task is about, if any. */
  employeeId: uuid.optional(),
  /** A bonus for finishing it. Recorded as a pending bonus when the person finishes with a note; a person still approves it. */
  bonusAmount: money.refine((v) => !v.startsWith('-') && /[1-9]/.test(v), 'must be more than zero').optional(),
}).strict();
/** A file handed in with a task (PDF, JPG or PNG). The bytes are then sent to the returned path. */
export const declareTaskFile = z.object({
  filename: text(150), contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']), sizeBytes: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
/** Changing a given task. A new person (userId) reassigns it; a null due date removes the date. */
export const updateAssignedTask = z.object({
  userId: uuid.optional(), title: text(200).optional(), notes: z.string().trim().max(2000).nullable().optional(), dueAt: when.nullable().optional(), priority: z.enum(TASK_PRIORITIES).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'nothing to update');
export const cancelTask = z.object({ reason: text(300) }).strict();
export const completeTask = z.object({ note: z.string().trim().max(1000).optional() }).strict();
export const assignedTaskQuery = z.object({ scope: z.enum(['mine', 'all']).default('mine'), status: z.enum(['open', 'in_progress', 'overdue', 'done', 'cancelled']).optional(), userId: uuid.optional(),
  /** Only tasks given to people in this team (department). */
  departmentId: uuid.optional() }).strict();
/** `level`: how senior the person is for giving tasks (4 company administrators, 3 HR, 2 managers, 1 staff). */
export type TaskAssignee = { userId: string; name: string; level: number };

// ---- who may give tasks to whom -------------------------------------------------------------------------------------
/** Who a role can reach at all: everyone, the people in its branches, its own team (its department and the people who report to it), or nobody. */
export const TASK_REACH = ['everyone', 'branch', 'team', 'none'] as const;
/** How senior the other person may be: anyone, the same level or below, or only below. */
export const TASK_UP_TO = ['anyone', 'same_or_below', 'below'] as const;
/** Seniority for giving tasks. A role not listed here (recruiter, employee, finance, a role the company made) is staff: 1. */
export const TASK_ROLE_LEVEL: Record<string, number> = { company_admin: 4, hr_admin: 3, store_manager: 2, department_manager: 2 };
export const TASK_LEVEL_NAME: Record<number, string> = { 4: 'Company administrators', 3: 'HR', 2: 'Managers', 1: 'Staff' };
export const taskLevelOf = (roleKeys: readonly string[]): number => Math.max(1, ...roleKeys.map((k) => TASK_ROLE_LEVEL[k] ?? 1));
export type TaskRule = { reach: (typeof TASK_REACH)[number]; upTo: (typeof TASK_UP_TO)[number] };
/** The rule each role starts with, until a company administrator changes it. */
export const TASK_RULE_DEFAULT: Record<string, TaskRule> = {
  company_admin: { reach: 'everyone', upTo: 'anyone' }, hr_admin: { reach: 'everyone', upTo: 'same_or_below' },
  store_manager: { reach: 'branch', upTo: 'below' }, department_manager: { reach: 'team', upTo: 'below' },
};
/** For any other role that has been allowed to give tasks. */
export const TASK_RULE_FALLBACK: TaskRule = { reach: 'team', upTo: 'same_or_below' };
export const setTaskRule = z.object({ reach: z.enum(TASK_REACH), upTo: z.enum(TASK_UP_TO) }).strict();
/** `custom`: the company changed it. `locked`: a company administrator can always give a task to anyone. */
export type TaskRuleView = TaskRule & { roleKey: string; roleName: string; level: number; custom: boolean; locked: boolean };
/** A task the caller gave to someone, and where it stands. */
export type AssignedTaskView = {
  id: string; userId: string; assigneeName: string; title: string; notes: string | null; dueAt: string | null; priority: string;
  status: 'open' | 'in_progress' | 'overdue' | 'done' | 'cancelled'; completedAt: string | null; assignedAt: string;
  assignedByUserId: string; assignedByName: string; completionNote: string | null; cancelReason: string | null; candidateId: string | null;
  employeeId: string | null; employeeName: string | null;
  /** The name of the file handed in with the task, once it has arrived. */
  attachmentName: string | null;
  bonusAmount: string | null;
};
