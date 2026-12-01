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
  budget: text(100),
};
const experienceInOrder = (v: { experienceMinMonths?: number | null; experienceMaxMonths?: number | null }) =>
  v.experienceMinMonths == null || v.experienceMaxMonths == null || v.experienceMaxMonths >= v.experienceMinMonths;
export const createJob = z.object({
  code, title: text(150), clientId: uuid.optional(), location: text(100).optional(), openings: z.number().int().min(1).max(1000).default(1), ownerUserId: uuid.optional(),
  description: jdFields.description.optional(), skills: jdFields.skills.optional(), experienceMinMonths: jdFields.experienceMinMonths.optional(),
  experienceMaxMonths: jdFields.experienceMaxMonths.optional(), budget: jdFields.budget.optional(),
}).strict().refine(experienceInOrder, { message: 'maximum experience cannot be below the minimum', path: ['experienceMaxMonths'] });
export const updateJob = z.object({
  title: text(150).optional(), location: text(100).nullable().optional(), openings: z.number().int().min(1).max(1000).optional(),
  ownerUserId: uuid.nullable().optional(), status: z.enum(JOB_STATUSES).optional(),
  description: jdFields.description.nullable().optional(), skills: jdFields.skills.optional(), experienceMinMonths: jdFields.experienceMinMonths.nullable().optional(),
  experienceMaxMonths: jdFields.experienceMaxMonths.nullable().optional(), budget: jdFields.budget.nullable().optional(),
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
};
export const createCandidate = z.object({ ...candidateFields, currentCtc: money.optional(), expectedCtc: money.optional() }).strict()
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
export const candidateListQuery = z.object({
  q: z.string().trim().max(100).optional(), stage: z.enum(CANDIDATE_STAGES).optional(), clientId: uuid.optional(), jobRequirementId: uuid.optional(),
  recruiterUserId: uuid.optional(), followUpDue: z.enum(['true']).optional(), archived: z.enum(['true']).optional(),
  /** Only candidates whose recruiter is the caller. */
  mine: z.enum(['true']).optional(), callStatus: z.enum(CALL_STATUSES).optional(),
  /** My candidates: marked interested on a call, or already past first contact in the pipeline. */
  pipeline: z.enum(['true']).optional(),
  /** Include custom-field values (the caller may see) for the extra columns of the calling sheet. */
  withCustom: z.enum(['true']).optional(),
  cursor: z.string().max(512).optional(), limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict();

export const ACTIVITY_TYPES = ['note', 'call', 'email', 'meeting', 'follow_up'] as const;
export const addActivity = z.object({ type: z.enum(ACTIVITY_TYPES), body: text(2000), dueAt: when.optional() }).strict()
  .refine((v) => v.type === 'follow_up' ? !!v.dueAt : !v.dueAt, { message: 'only follow-ups have a due time, and they need one', path: ['dueAt'] });

export type ClientView = { id: string; code: string; name: string; contact: Record<string, unknown>; status: string };
export type JobView = {
  id: string; code: string; title: string; clientId: string | null; location: string | null; openings: number; filled: number; status: string; ownerUserId: string | null; openedAt: string; closedAt: string | null;
  description: string | null; skills: string[]; experienceMinMonths: number | null; experienceMaxMonths: number | null; budget: string | null; activeCandidates: number;
};
export type CandidateView = {
  id: string; candidateCode: string; firstName: string; lastName: string | null; email: string | null; phone: string | null; city: string | null; source: string | null;
  clientId: string | null; jobRequirementId: string | null; roleTitle: string | null; recruiterUserId: string | null;
  totalExperienceMonths: number | null; relevantExperienceMonths: number | null; noticePeriodDays: number | null; availableFrom: string | null;
  stage: CandidateStage; nextFollowUpAt: string | null; closureReason: string | null; tags: string[]; convertedEmployeeId: string | null; archived: boolean; version: number;
  callStatus: CallStatus; lastCalledAt: string | null; updatedAt: string;
  custom?: Record<string, unknown>;
  currentCtc?: string | null; expectedCtc?: string | null;
};
export type StageHistoryView = { id: string; fromStage: string | null; toStage: string; reason: string | null; actorUserId: string | null; changedAt: string };
export type ActivityView = { id: string; type: string; body: string; dueAt: string | null; completedAt: string | null; createdBy: string | null; createdAt: string };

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
};
export type PerformanceView = {
  userId: string; period: Period; from: string; to: string;
  /** Joined in the period. */ closures: number;
  /** Selected or offered, not joined yet (right now). */ pendingClosures: number;
  /** Submitted to the client or interviewing (right now). */ pendingSelection: number;
  target: number | null; achievementPercent: number | null;
  months: Array<{ month: string; target: number | null; closures: number }>;
  earnings: { incentive: string; bonus: string; reward: string; currency: string };
};
export const setTarget = z.object({ userId: uuid, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'expected YYYY-MM'), targetClosures: z.number().int().min(0).max(10000) }).strict();
export type TargetView = { userId: string; month: string; targetClosures: number; setBy: string | null; updatedAt: string };
export const EARNING_KINDS = ['incentive', 'bonus', 'reward'] as const;
export const recordEarning = z.object({
  userId: uuid, kind: z.enum(EARNING_KINDS), amount: money.refine((v) => !v.startsWith('-') && /[1-9]/.test(v), 'must be more than zero'), earnedOn: isoDate, title: text(150), note: z.string().trim().max(1000).optional(),
}).strict();
export const voidEarning = z.object({ reason: text(300) }).strict();
export type EarningView = { id: string; userId: string; kind: string; amount: string; currency: string; earnedOn: string; title: string; note: string | null; status: string; voidReason: string | null; createdAt: string };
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
};
