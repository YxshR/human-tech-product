import { Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { hasPermission } from '@convoy/authz';
import {
  AssignedTaskView, IncentivePreview, RewardRuleView, saveRewardRule, updateRewardRule, TASK_ROLE_LEVEL, TASK_RULE_DEFAULT, TASK_RULE_FALLBACK, TaskRuleView, setTaskRule, taskLevelOf, EARNING_KINDS, EarningStatus, EarningView, IncentiveRules, InterviewView, MyTaskItem, TaskAssignee, PerformanceView, Period, PlacementView, RecruiterReport, RecruiterView, TargetView,
  assignTask, assignedTaskQuery, cancelTask, completeTask, createUserTask, interviewListQuery, setIncentiveRules, updateAssignedTask, payEarning, performanceQuery, recordEarning, recruiterReportQuery, scheduleInterview, setTarget, updateInterview, voidEarning,
} from '@convoy/contracts';
import { Database } from '../db';
import { RequestAuth } from '../auth/auth-context';
import { AuditService } from '../common/audit';
import { notify } from '../common/notify';
import { ApiError, forbidden, notFound } from '../common/errors';
import { tenantToday } from '../common/employee-access';

const ctxOf = (a: RequestAuth, reason?: string) => ({ tenantId: a.tenantId, userId: a.userId, reason });
type Row = Record<string, unknown>;
const s = (v: unknown): string | null => (v as string | null) ?? null;
const iso = (d: unknown): string | null => (d ? (d as Date).toISOString() : null);
const invalid = (path: string, message: string) => new ApiError('validation_failed', 422, message, [{ path, message }]);

/** A member's name: their employee record's name if they have one, else the name on their sign-in. */
const PERSON = (col: string) => `(SELECT COALESCE(NULLIF(trim(pe.first_name || ' ' || COALESCE(pe.last_name,'')), ''), pu.display_name, pu.email_normalized) FROM users pu
  LEFT JOIN employees pe ON pe.tenant_id=$1 AND pe.user_id=pu.id WHERE pu.id=${col} LIMIT 1)`;
const ASSIGNED = `SELECT t.id, t.owner_user_id, ${PERSON('t.owner_user_id')} AS assignee, t.title, t.notes, t.due_at, t.priority, t.completed_at, t.assigned_at, t.assigned_by,
  ${PERSON('t.assigned_by')} AS assigner, t.started_at, t.cancelled_at, t.cancel_reason, t.completion_note, t.candidate_id, t.employee_id, t.bonus_amount::text AS bonus_amount,
  (SELECT trim(re.first_name || ' ' || COALESCE(re.last_name,'')) FROM employees re WHERE re.tenant_id=t.tenant_id AND re.id=t.employee_id) AS employee_name,
  (SELECT f.original_filename FROM stored_files f WHERE f.tenant_id=t.tenant_id AND f.id=t.completion_file_id AND f.status='clean') AS attachment_name FROM user_tasks t`;
const assignedView = (r: Row): AssignedTaskView => ({
  id: r.id as string, userId: r.owner_user_id as string, assigneeName: (r.assignee as string | null) ?? '—', title: r.title as string, notes: s(r.notes), dueAt: iso(r.due_at), priority: r.priority as string,
  status: r.cancelled_at ? 'cancelled' : r.completed_at ? 'done' : r.due_at && (r.due_at as Date).getTime() < Date.now() ? 'overdue' : r.started_at ? 'in_progress' : 'open',
  completedAt: iso(r.completed_at), assignedAt: (r.assigned_at as Date).toISOString(), assignedByUserId: r.assigned_by as string, assignedByName: (r.assigner as string | null) ?? '—',
  completionNote: s(r.completion_note), cancelReason: s(r.cancel_reason), candidateId: s(r.candidate_id),
  employeeId: s(r.employee_id), employeeName: s(r.employee_name), attachmentName: s(r.attachment_name), bonusAmount: s(r.bonus_amount),
});
const dueText = (d: string | Date | null | undefined): string | undefined => (d ? `Due ${new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}` : undefined);

// ---- calendar helpers (dates are plain YYYY-MM-DD strings in the company's time zone) ----------------------------------
const ym = (y: number, m: number): string => `${y}-${String(m).padStart(2, '0')}`;
/** Month `m` (1-12) of year `y`, moved by `n` months. */
const addMonths = (y: number, m: number, n: number): [number, number] => { const t = y * 12 + (m - 1) + n; return [Math.floor(t / 12), (t % 12) + 1]; };
const lastDay = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const SIZE: Record<Period, number> = { month: 1, quarter: 3, half_year: 6, year: 12 };

/**
 * The period containing `on`. Quarters, halves and years follow the company's financial year (April by default in
 * India), so "this quarter" means the same thing here as in the accounts.
 */
export function periodRange(on: string, period: Period, fyStartMonth: number): { from: string; to: string; months: string[] } {
  const y = Number(on.slice(0, 4)); const m = Number(on.slice(5, 7));
  const size = SIZE[period];
  let start: [number, number];
  if (period === 'month') start = [y, m];
  else {
    const fyYear = m >= fyStartMonth ? y : y - 1;
    const offset = (m - fyStartMonth + 12) % 12;
    start = addMonths(fyYear, fyStartMonth, Math.floor(offset / size) * size);
  }
  const months = Array.from({ length: size }, (_, i) => { const [yy, mm] = addMonths(start[0], start[1], i); return ym(yy, mm); });
  const [ey, em] = addMonths(start[0], start[1], size - 1);
  return { from: `${months[0]}-01`, to: `${ym(ey, em)}-${String(lastDay(ey, em)).padStart(2, '0')}`, months };
}

const INTERVIEW = `SELECT i.id, i.candidate_id, trim(k.first_name || ' ' || COALESCE(k.last_name,'')) AS candidate_name, k.candidate_code, k.recruiter_user_id,
  COALESCE(i.job_requirement_id, k.job_requirement_id) AS job_requirement_id, j.title AS job_title, cl.name AS client_name,
  i.round_name, i.scheduled_at, i.duration_minutes, i.mode, i.location, i.interviewer, i.status, i.outcome, i.feedback
  FROM candidate_interviews i
  JOIN candidates k ON k.tenant_id=i.tenant_id AND k.id=i.candidate_id
  LEFT JOIN job_requirements j ON j.tenant_id=i.tenant_id AND j.id=COALESCE(i.job_requirement_id, k.job_requirement_id)
  LEFT JOIN clients cl ON cl.tenant_id=k.tenant_id AND cl.id=COALESCE(j.client_id, k.client_id)`;
const interviewView = (r: Row): InterviewView => ({
  id: r.id as string, candidateId: r.candidate_id as string, candidateName: r.candidate_name as string, candidateCode: r.candidate_code as string,
  jobRequirementId: s(r.job_requirement_id), jobTitle: s(r.job_title), clientName: s(r.client_name), recruiterUserId: s(r.recruiter_user_id),
  roundName: r.round_name as string, scheduledAt: (r.scheduled_at as Date).toISOString(), durationMinutes: r.duration_minutes as number, mode: r.mode as string,
  location: s(r.location), interviewer: s(r.interviewer), status: r.status as string, outcome: s(r.outcome), feedback: s(r.feedback),
});
/**
 * What a stored status reads as on `today`. Stored 'active' is an approved entry (the name predates the ledger);
 * a pending entry whose eligibility date has come is "eligible": it is waiting for the company to approve it.
 */
export function earningStatus(stored: string, eligibleOn: string | null, today: string): EarningStatus {
  if (stored === 'active') return 'approved';
  if (stored === 'pending') return eligibleOn !== null && eligibleOn <= today ? 'eligible' : 'pending';
  return stored as EarningStatus;
}
/** A calendar date moved by whole days. */
export const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const EARNING = `SELECT e.id, e.user_id, e.kind, e.amount::text AS amount, e.currency, to_char(e.earned_on,'YYYY-MM-DD') AS earned_on, e.title, e.note, e.status, e.void_reason, e.created_at,
  e.candidate_id, to_char(e.eligible_on,'YYYY-MM-DD') AS eligible_on, e.approved_at, to_char(e.paid_on,'YYYY-MM-DD') AS paid_on, e.source,
  (SELECT trim(k.first_name || ' ' || COALESCE(k.last_name,'')) FROM candidates k WHERE k.tenant_id=e.tenant_id AND k.id=e.candidate_id) AS candidate_name
  FROM recruiter_earnings e`;
const earningView = (r: Row, today: string): EarningView => ({
  id: r.id as string, userId: r.user_id as string, kind: r.kind as string, amount: r.amount as string, currency: (r.currency as string).trim(), earnedOn: r.earned_on as string,
  title: r.title as string, note: s(r.note), status: earningStatus(r.status as string, s(r.eligible_on), today), voidReason: s(r.void_reason), createdAt: (r.created_at as Date).toISOString(),
  candidateId: s(r.candidate_id), candidateName: s(r.candidate_name), eligibleOn: s(r.eligible_on), approvedAt: iso(r.approved_at), paidOn: s(r.paid_on),
  source: (['policy', 'task', 'rule'] as const).find((x) => x === r.source) ?? 'manual',
});
/** When the candidate joined, in the company's own days. Null when they have not joined. */
const JOINED_ON = `(SELECT to_char((max(h.changed_at) AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date,'YYYY-MM-DD')
  FROM candidate_stage_history h WHERE h.tenant_id=$1 AND h.candidate_id=$2 AND h.to_stage='joined')`;

/**
 * Everything a recruiter's day is built around that is not the candidate record itself: interviews, placements,
 * targets and what they have earned, and their task list.
 */
@Injectable()
export class RecruiterService {
  constructor(@Inject(Database) private readonly db: Database, @Inject(AuditService) private readonly audit: AuditService) {}

  /** A recruiter sees their own numbers; seeing someone else's needs a performance permission. */
  private subject(a: RequestAuth, userId?: string): string {
    if (userId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) throw invalid('userId', 'expected a user id');
    const id = userId ?? a.userId;
    if (id !== a.userId && !hasPermission(a, 'recruiter.read_performance') && !hasPermission(a, 'recruiter.manage_performance')) throw forbidden('You can only see your own performance');
    return id;
  }
  private async assertMember(c: PoolClient, a: RequestAuth, userId: string, path = 'userId'): Promise<void> {
    if (!(await c.query(`SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'`, [a.tenantId, userId])).rows[0]) {
      throw invalid(path, 'that user is not an active member of this company');
    }
  }

  // ---- recruiters ---------------------------------------------------------------------------------------------------
  /** Active members whose roles let them work on candidates. */
  async recruiters(a: RequestAuth): Promise<RecruiterView[]> {
    return this.db.run(ctxOf(a), async (c) => (await c.query<{ user_id: string; email: string; name: string }>(
      `SELECT DISTINCT m.user_id, u.email_normalized AS email, COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')), ''), u.display_name) AS name
         FROM tenant_memberships m JOIN users u ON u.id=m.user_id
         JOIN membership_roles mr ON mr.tenant_id=m.tenant_id AND mr.user_id=m.user_id
         JOIN role_permissions rp ON rp.tenant_id=mr.tenant_id AND rp.role_id=mr.role_id AND rp.permission_key='candidate.create'
         LEFT JOIN employees e ON e.tenant_id=m.tenant_id AND e.user_id=m.user_id
        WHERE m.tenant_id=$1 AND m.status='active' ORDER BY name`, [a.tenantId])).rows.map((r) => ({ userId: r.user_id, email: r.email, name: r.name })));
  }

  // ---- interviews ---------------------------------------------------------------------------------------------------
  async listInterviews(a: RequestAuth, query: unknown): Promise<InterviewView[]> {
    const q = interviewListQuery.parse(query);
    const params: unknown[] = [a.tenantId]; const where = ['i.tenant_id=$1'];
    const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
    if (q.from) where.push(`i.scheduled_at >= ${add(q.from)}`);
    if (q.to) where.push(`i.scheduled_at < ${add(q.to)}`);
    if (q.status) where.push(`i.status=${add(q.status)}`);
    if (q.candidateId) where.push(`i.candidate_id=${add(q.candidateId)}`);
    if (q.mine) where.push(`k.recruiter_user_id=${add(a.userId)}`);
    return this.db.run(ctxOf(a), async (c) =>
      (await c.query(`${INTERVIEW} WHERE ${where.join(' AND ')} ORDER BY i.scheduled_at, i.id LIMIT 500`, params)).rows.map(interviewView));
  }

  async scheduleInterview(a: RequestAuth, candidateId: string, body: unknown): Promise<InterviewView> {
    const b = scheduleInterview.parse(body);
    return this.db.run(ctxOf(a, 'interview scheduled'), async (c) => {
      const k = (await c.query<{ current_stage: string; archived_at: Date | null; recruiter_user_id: string | null; first_name: string; job_requirement_id: string | null }>(
        'SELECT current_stage, archived_at, recruiter_user_id, first_name, job_requirement_id FROM candidates WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [a.tenantId, candidateId])).rows[0];
      if (!k) throw notFound('candidate');
      if (k.archived_at) throw new ApiError('invalid_state', 409, 'An archived candidate cannot be interviewed');
      if (['joined', 'rejected', 'withdrawn'].includes(k.current_stage)) throw new ApiError('invalid_state', 409, `The candidate is ${k.current_stage.replace('_', ' ')}; reopen them before scheduling an interview`);
      if (b.jobRequirementId && !(await c.query('SELECT 1 FROM job_requirements WHERE tenant_id=$1 AND id=$2', [a.tenantId, b.jobRequirementId])).rows[0]) throw invalid('jobRequirementId', 'unknown job requirement');
      const id = (await c.query<{ id: string }>(
        `INSERT INTO candidate_interviews (tenant_id, candidate_id, job_requirement_id, round_name, scheduled_at, duration_minutes, mode, location, interviewer, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [a.tenantId, candidateId, b.jobRequirementId ?? null, b.roundName, b.scheduledAt, b.durationMinutes, b.mode, b.location ?? null, b.interviewer ?? null, a.userId])).rows[0]!.id;
      // An interview means the candidate is at the interview stage: move them forward if they were earlier in the pipeline.
      if (['lead_new', 'contacted', 'screening', 'submitted_to_client', 'on_hold'].includes(k.current_stage)) {
        await c.query(`UPDATE candidates SET current_stage='interview' WHERE tenant_id=$1 AND id=$2`, [a.tenantId, candidateId]);
      }
      await this.audit.record(c, a, 'interview.schedule', 'candidate_interviews', id, null, { candidateId, scheduledAt: b.scheduledAt, roundName: b.roundName });
      if (k.recruiter_user_id && k.recruiter_user_id !== a.userId) {
        await notify(c, { tenantId: a.tenantId, userIds: [k.recruiter_user_id], eventKey: 'interview.scheduled', title: `Interview scheduled for ${k.first_name}`,
          body: `${b.roundName}, ${new Date(b.scheduledAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}`,
          data: { candidateId, interviewId: id }, dedupeKey: `interview-scheduled:${id}` });
      }
      return interviewView((await c.query(`${INTERVIEW} WHERE i.tenant_id=$1 AND i.id=$2`, [a.tenantId, id])).rows[0]!);
    });
  }

  async updateInterview(a: RequestAuth, id: string, body: unknown): Promise<InterviewView> {
    const b = updateInterview.parse(body);
    return this.db.run(ctxOf(a, 'interview updated'), async (c) => {
      const cur = (await c.query<{ status: string; outcome: string | null; candidate_id: string }>(
        'SELECT status, outcome, candidate_id FROM candidate_interviews WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [a.tenantId, id])).rows[0];
      if (!cur) throw notFound('interview');
      if (cur.status === 'cancelled' && (b.status === undefined || b.status === 'cancelled')) throw new ApiError('invalid_state', 409, 'This interview was cancelled; schedule a new one instead');
      const status = b.status ?? cur.status;
      const outcome = 'outcome' in b ? (b.outcome ?? null) : status === 'completed' ? cur.outcome : null;
      if (outcome && status !== 'completed') throw invalid('outcome', 'only a completed interview has an outcome');
      const COL: Record<string, string> = { roundName: 'round_name', scheduledAt: 'scheduled_at', durationMinutes: 'duration_minutes', mode: 'mode', location: 'location', interviewer: 'interviewer', feedback: 'feedback' };
      const sets = ['status=$3', 'outcome=$4']; const params: unknown[] = [a.tenantId, id, status, outcome];
      for (const [k, v] of Object.entries(b)) { if (COL[k]) { params.push(v ?? null); sets.push(`${COL[k]}=$${params.length}`); } }
      await c.query(`UPDATE candidate_interviews SET ${sets.join(', ')} WHERE tenant_id=$1 AND id=$2`, params);
      await this.audit.record(c, a, 'interview.update', 'candidate_interviews', id, { status: cur.status, outcome: cur.outcome }, { status, outcome, fields: Object.keys(b) });
      return interviewView((await c.query(`${INTERVIEW} WHERE i.tenant_id=$1 AND i.id=$2`, [a.tenantId, id])).rows[0]!);
    });
  }

  // ---- placements ---------------------------------------------------------------------------------------------------
  /** Candidates who joined, newest first. The joining date is when the stage moved to joined. */
  async placements(a: RequestAuth, q: { mine?: string; from?: string; to?: string }): Promise<PlacementView[]> {
    const params: unknown[] = [a.tenantId]; const where = [`k.tenant_id=$1`, `k.current_stage='joined'`];
    const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
    if (q.mine === 'true') where.push(`k.recruiter_user_id=${add(a.userId)}`);
    for (const [k, v] of [['from', q.from], ['to', q.to]] as const) if (v !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw invalid(k, 'expected YYYY-MM-DD');
    if (q.from) where.push(`h.joined_on >= ${add(q.from)}::date`);
    if (q.to) where.push(`h.joined_on <= ${add(q.to)}::date`);
    return this.db.run(ctxOf(a), async (c) => {
      const today = await tenantToday(c, a.tenantId);
      const days = (await c.query<{ d: number }>('SELECT incentive_eligibility_days AS d FROM tenants WHERE id=$1', [a.tenantId])).rows[0]!.d;
      // What a placement's incentive is worth is the recruiter's own business (and their lead's): others see no status.
      const all = hasPermission(a, 'recruiter.read_performance') || hasPermission(a, 'recruiter.manage_performance');
      return (await c.query(
      `SELECT k.id, k.candidate_code, trim(k.first_name || ' ' || COALESCE(k.last_name,'')) AS name, k.role_title, k.job_requirement_id, j.title AS job_title,
              cl.name AS client_name, k.recruiter_user_id, k.converted_employee_id, to_char(h.joined_on,'YYYY-MM-DD') AS joined_on,
              inc.status AS incentive_status, to_char(inc.eligible_on,'YYYY-MM-DD') AS incentive_eligible_on
         FROM candidates k
         LEFT JOIN LATERAL (SELECT e.status, e.eligible_on FROM recruiter_earnings e WHERE e.tenant_id=k.tenant_id AND e.candidate_id=k.id AND e.kind='incentive' AND e.status<>'void' LIMIT 1) inc ON true
         JOIN LATERAL (SELECT (max(changed_at) AT TIME ZONE (SELECT timezone FROM tenants WHERE id=k.tenant_id))::date AS joined_on
                         FROM candidate_stage_history WHERE tenant_id=k.tenant_id AND candidate_id=k.id AND to_stage='joined') h ON true
         LEFT JOIN job_requirements j ON j.tenant_id=k.tenant_id AND j.id=k.job_requirement_id
         LEFT JOIN clients cl ON cl.tenant_id=k.tenant_id AND cl.id=COALESCE(k.client_id, j.client_id)
        WHERE ${where.join(' AND ')} ORDER BY h.joined_on DESC, k.candidate_code LIMIT 500`, params)).rows.map((r) => ({
      candidateId: r.id, candidateCode: r.candidate_code, candidateName: r.name, roleTitle: r.role_title, jobRequirementId: r.job_requirement_id, jobTitle: r.job_title,
      clientName: r.client_name, recruiterUserId: r.recruiter_user_id, joinedOn: r.joined_on, convertedEmployeeId: r.converted_employee_id,
      finalStatus: 'joined', incentiveEligibleOn: r.incentive_eligible_on ?? addDays(r.joined_on, days),
      incentiveStatus: r.incentive_status && (all || r.recruiter_user_id === a.userId) ? earningStatus(r.incentive_status, r.incentive_eligible_on, today) : null,
    }));
    });
  }

  // ---- performance --------------------------------------------------------------------------------------------------
  async performance(a: RequestAuth, query: unknown): Promise<PerformanceView> {
    const q = performanceQuery.parse(query);
    const userId = this.subject(a, q.userId);
    return this.db.run(ctxOf(a), async (c) => {
      const t = (await c.query<{ fy: number }>('SELECT fiscal_year_start_month AS fy FROM tenants WHERE id=$1', [a.tenantId])).rows[0]!;
      const on = q.on ?? (await tenantToday(c, a.tenantId));
      const { from, to, months } = periodRange(on, q.period, t.fy);
      const closures = (await c.query<{ month: string; n: number }>(
        `SELECT to_char(d,'YYYY-MM') AS month, count(*)::int AS n FROM (
           SELECT (max(h.changed_at) AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date AS d
             FROM candidates k JOIN candidate_stage_history h ON h.tenant_id=k.tenant_id AND h.candidate_id=k.id AND h.to_stage='joined'
            WHERE k.tenant_id=$1 AND k.recruiter_user_id=$2 AND k.current_stage='joined' GROUP BY k.id) x
          WHERE d BETWEEN $3::date AND $4::date GROUP BY 1`, [a.tenantId, userId, from, to])).rows;
      const pending = (await c.query<{ closures: number; selection: number }>(
        `SELECT count(*) FILTER (WHERE current_stage='selected_offer')::int AS closures,
                count(*) FILTER (WHERE current_stage IN ('submitted_to_client','interview'))::int AS selection
           FROM candidates WHERE tenant_id=$1 AND recruiter_user_id=$2 AND archived_at IS NULL`, [a.tenantId, userId])).rows[0]!;
      const targets = (await c.query<{ month: string; n: number }>(
        `SELECT to_char(month,'YYYY-MM') AS month, target_closures AS n FROM recruiter_targets WHERE tenant_id=$1 AND user_id=$2 AND month BETWEEN $3::date AND $4::date`,
        [a.tenantId, userId, from, to])).rows;
      const today = await tenantToday(c, a.tenantId);
      const earned = (await c.query<{ kind: string; pending: string; eligible: string; approved: string; paid: string }>(
        `SELECT kind,
                COALESCE(sum(amount) FILTER (WHERE status='pending' AND eligible_on > $5::date), 0)::numeric(14,2)::text AS pending,
                COALESCE(sum(amount) FILTER (WHERE status='pending' AND eligible_on <= $5::date), 0)::numeric(14,2)::text AS eligible,
                COALESCE(sum(amount) FILTER (WHERE status='active'), 0)::numeric(14,2)::text AS approved,
                COALESCE(sum(amount) FILTER (WHERE status='paid'), 0)::numeric(14,2)::text AS paid
           FROM recruiter_earnings WHERE tenant_id=$1 AND user_id=$2 AND status<>'void' AND earned_on BETWEEN $3::date AND $4::date GROUP BY kind`,
        [a.tenantId, userId, from, to, today])).rows;
      const byMonth = new Map(closures.map((r) => [r.month, r.n]));
      const targetByMonth = new Map(targets.map((r) => [r.month, r.n]));
      const total = closures.reduce((n, r) => n + r.n, 0);
      const target = targets.length ? targets.reduce((n, r) => n + r.n, 0) : null;
      // "Earned" is what the company has confirmed: approved or paid. Pending and eligible money is shown apart, never as earned.
      const cents = (v: string) => Math.round(Number(v) * 100);
      const money = (k: string) => { const r = earned.find((x) => x.kind === k); return r ? ((cents(r.approved) + cents(r.paid)) / 100).toFixed(2) : '0.00'; };
      return {
        userId, period: q.period, from, to, closures: total, pendingClosures: pending.closures, pendingSelection: pending.selection,
        target, achievementPercent: target ? Math.round((total / target) * 100) : null, remaining: target === null ? null : Math.max(target - total, 0),
        earningsByStatus: EARNING_KINDS.map((kind) => { const r = earned.find((x) => x.kind === kind); return { kind, pending: r?.pending ?? '0.00', eligible: r?.eligible ?? '0.00', approved: r?.approved ?? '0.00', paid: r?.paid ?? '0.00' }; }),
        months: months.map((m) => ({ month: m, target: targetByMonth.get(m) ?? null, closures: byMonth.get(m) ?? 0 })),
        earnings: { incentive: money('incentive'), bonus: money('bonus'), reward: money('reward'), currency: 'INR' },
      };
    });
  }

  // ---- targets ------------------------------------------------------------------------------------------------------
  async listTargets(a: RequestAuth, q: { userId?: string; year?: string }): Promise<TargetView[]> {
    const params: unknown[] = [a.tenantId]; const where = ['tenant_id=$1'];
    if (q.userId || (!hasPermission(a, 'recruiter.read_performance') && !hasPermission(a, 'recruiter.manage_performance'))) { params.push(this.subject(a, q.userId)); where.push(`user_id=$${params.length}`); }
    if (q.year) { if (!/^\d{4}$/.test(q.year)) throw invalid('year', 'expected a year'); params.push(Number(q.year)); where.push(`extract(year FROM month)=$${params.length}`); }
    return this.db.run(ctxOf(a), async (c) => (await c.query(
      `SELECT user_id, to_char(month,'YYYY-MM') AS month, target_closures, set_by, updated_at FROM recruiter_targets WHERE ${where.join(' AND ')} ORDER BY month DESC, user_id LIMIT 1000`, params))
      .rows.map((r) => ({ userId: r.user_id, month: r.month, targetClosures: r.target_closures, setBy: r.set_by, updatedAt: (r.updated_at as Date).toISOString() })));
  }
  async setTarget(a: RequestAuth, body: unknown): Promise<TargetView> {
    const b = setTarget.parse(body);
    return this.db.run(ctxOf(a, 'target set'), async (c) => {
      await this.assertMember(c, a, b.userId);
      const before = (await c.query<{ n: number }>('SELECT target_closures AS n FROM recruiter_targets WHERE tenant_id=$1 AND user_id=$2 AND month=$3::date', [a.tenantId, b.userId, `${b.month}-01`])).rows[0];
      const r = (await c.query(
        `INSERT INTO recruiter_targets (tenant_id, user_id, month, target_closures, set_by) VALUES ($1,$2,$3::date,$4,$5)
         ON CONFLICT (tenant_id, user_id, month) DO UPDATE SET target_closures=EXCLUDED.target_closures, set_by=EXCLUDED.set_by
         RETURNING user_id, to_char(month,'YYYY-MM') AS month, target_closures, set_by, updated_at`,
        [a.tenantId, b.userId, `${b.month}-01`, b.targetClosures, a.userId])).rows[0]!;
      await this.audit.record(c, a, 'recruiter.target_set', 'recruiter_targets', null, before ? { userId: b.userId, month: b.month, target: before.n } : null, { userId: b.userId, month: b.month, target: b.targetClosures });
      if (b.userId !== a.userId) {
        await notify(c, { tenantId: a.tenantId, userIds: [b.userId], eventKey: 'recruiter.target_set', title: `Your target for ${b.month} is ${b.targetClosures} closure${b.targetClosures === 1 ? '' : 's'}`,
          data: { month: b.month }, dedupeKey: `target:${b.month}:${b.targetClosures}` });
      }
      return { userId: r.user_id, month: r.month, targetClosures: r.target_closures, setBy: r.set_by, updatedAt: (r.updated_at as Date).toISOString() };
    });
  }

  // ---- my recruiting report ------------------------------------------------------------------------------------------
  /**
   * One recruiter's activity month by month: calls logged, calls that ended "interested", interviews held or due,
   * placements, target and what was confirmed as earned. The same definitions as the dashboard, so the two always agree.
   */
  async report(a: RequestAuth, query: unknown): Promise<RecruiterReport> {
    const q = recruiterReportQuery.parse(query);
    const userId = this.subject(a, q.userId);
    const perf = await this.performance(a, { period: q.period, userId: q.userId, on: q.on });
    return this.db.run(ctxOf(a), async (c) => {
      const tz = `(SELECT timezone FROM tenants WHERE id=$1)`;
      const interested = `(f.call_status='interested' OR (f.call_status IS NULL AND f.body LIKE 'Call: interested%'))`;
      const calls = (await c.query<{ month: string; calls: number; interested: number }>(
        `SELECT to_char((f.created_at AT TIME ZONE ${tz})::date,'YYYY-MM') AS month, count(*)::int AS calls, count(*) FILTER (WHERE ${interested})::int AS interested
           FROM candidate_activities f WHERE f.tenant_id=$1 AND f.created_by=$2 AND f.activity_type='call'
            AND (f.created_at AT TIME ZONE ${tz})::date BETWEEN $3::date AND $4::date GROUP BY 1`, [a.tenantId, userId, perf.from, perf.to])).rows;
      const interviews = (await c.query<{ month: string; n: number }>(
        `SELECT to_char((i.scheduled_at AT TIME ZONE ${tz})::date,'YYYY-MM') AS month, count(*)::int AS n
           FROM candidate_interviews i JOIN candidates k ON k.tenant_id=i.tenant_id AND k.id=i.candidate_id
          WHERE i.tenant_id=$1 AND k.recruiter_user_id=$2 AND i.status IN ('scheduled','completed')
            AND (i.scheduled_at AT TIME ZONE ${tz})::date BETWEEN $3::date AND $4::date GROUP BY 1`, [a.tenantId, userId, perf.from, perf.to])).rows;
      const earned = (await c.query<{ month: string; total: string }>(
        `SELECT to_char(earned_on,'YYYY-MM') AS month, sum(amount)::numeric(14,2)::text AS total FROM recruiter_earnings
          WHERE tenant_id=$1 AND user_id=$2 AND status IN ('active','paid') AND earned_on BETWEEN $3::date AND $4::date GROUP BY 1`, [a.tenantId, userId, perf.from, perf.to])).rows;
      const now = (await c.query<{ calls: number; interested: number; due_today: number; overdue: number }>(
        `SELECT (SELECT count(*)::int FROM candidate_activities f WHERE f.tenant_id=$1 AND f.created_by=$2 AND f.activity_type='call' AND (f.created_at AT TIME ZONE ${tz})::date = (now() AT TIME ZONE ${tz})::date) AS calls,
                (SELECT count(*)::int FROM candidate_activities f WHERE f.tenant_id=$1 AND f.created_by=$2 AND f.activity_type='call' AND ${interested} AND (f.created_at AT TIME ZONE ${tz})::date = (now() AT TIME ZONE ${tz})::date) AS interested,
                (SELECT count(*)::int FROM candidates k WHERE k.tenant_id=$1 AND k.recruiter_user_id=$2 AND k.archived_at IS NULL AND k.current_stage NOT IN ('joined','rejected','withdrawn')
                    AND k.next_follow_up_at >= now() AND (k.next_follow_up_at AT TIME ZONE ${tz})::date = (now() AT TIME ZONE ${tz})::date) AS due_today,
                (SELECT count(*)::int FROM candidates k WHERE k.tenant_id=$1 AND k.recruiter_user_id=$2 AND k.archived_at IS NULL AND k.current_stage NOT IN ('joined','rejected','withdrawn')
                    AND k.next_follow_up_at < now()) AS overdue`, [a.tenantId, userId])).rows[0]!;
      const by = <T extends { month: string }>(rows: T[]) => new Map(rows.map((r) => [r.month, r]));
      const cm = by(calls); const im = by(interviews); const em = by(earned);
      const months = perf.months.map((m) => ({ month: m.month, calls: cm.get(m.month)?.calls ?? 0, interested: cm.get(m.month)?.interested ?? 0, interviews: im.get(m.month)?.n ?? 0,
        placements: m.closures, target: m.target, earned: em.get(m.month)?.total ?? '0.00' }));
      const sum = (k: 'calls' | 'interested' | 'interviews') => months.reduce((n, m) => n + m[k], 0);
      return {
        userId, period: perf.period, from: perf.from, to: perf.to, months,
        totals: { calls: sum('calls'), interested: sum('interested'), interviews: sum('interviews'), placements: perf.closures, target: perf.target, achievementPercent: perf.achievementPercent,
          earned: (months.reduce((n, m) => n + Math.round(Number(m.earned) * 100), 0) / 100).toFixed(2) },
        today: { calls: now.calls, interested: now.interested, followUpsToday: now.due_today, followUpsOverdue: now.overdue },
      };
    });
  }

  // ---- earnings -----------------------------------------------------------------------------------------------------
  private async earning(c: PoolClient, a: RequestAuth, id: string): Promise<EarningView> {
    return earningView((await c.query(`${EARNING} WHERE e.tenant_id=$1 AND e.id=$2`, [a.tenantId, id])).rows[0]!, await tenantToday(c, a.tenantId));
  }
  async listEarnings(a: RequestAuth, q: { userId?: string }): Promise<EarningView[]> {
    const params: unknown[] = [a.tenantId]; const where = ['e.tenant_id=$1'];
    if (q.userId || (!hasPermission(a, 'recruiter.read_performance') && !hasPermission(a, 'recruiter.manage_performance'))) { params.push(this.subject(a, q.userId)); where.push(`e.user_id=$${params.length}`); }
    return this.db.run(ctxOf(a), async (c) => {
      const today = await tenantToday(c, a.tenantId);
      return (await c.query(`${EARNING} WHERE ${where.join(' AND ')} ORDER BY e.earned_on DESC, e.created_at DESC LIMIT 500`, params)).rows.map((r) => earningView(r, today));
    });
  }
  /**
   * Records an entry. An incentive for a placement waits until the candidate has been with the client for the
   * company's eligibility period (90 days unless changed): until then it is pending, then eligible, and it counts as
   * earned only once approved. An entry with no waiting period is approved as it is recorded.
   */
  async recordEarning(a: RequestAuth, body: unknown): Promise<EarningView> {
    const b = recordEarning.parse(body);
    return this.db.run(ctxOf(a, 'earning recorded'), async (c) => {
      await this.assertMember(c, a, b.userId);
      const today = await tenantToday(c, a.tenantId);
      let eligibleOn = b.eligibleOn ?? null;
      if (b.candidateId) {
        const k = (await c.query<{ recruiter_user_id: string | null; current_stage: string; joined_on: string | null }>(
          `SELECT recruiter_user_id, current_stage, ${JOINED_ON} AS joined_on FROM candidates WHERE tenant_id=$1 AND id=$2`, [a.tenantId, b.candidateId])).rows[0];
        if (!k) throw invalid('candidateId', 'unknown candidate');
        if (k.current_stage !== 'joined' || !k.joined_on) throw invalid('candidateId', 'only a candidate who has joined can earn an incentive');
        if (k.recruiter_user_id !== b.userId) throw invalid('candidateId', 'this placement belongs to another recruiter');
        if ((await c.query(`SELECT 1 FROM recruiter_earnings WHERE tenant_id=$1 AND candidate_id=$2 AND kind=$3 AND status<>'void'`, [a.tenantId, b.candidateId, b.kind])).rows[0]) {
          throw new ApiError('conflict', 409, `This placement already has ${b.kind === 'incentive' ? 'an incentive' : `a ${b.kind}`}. Void that entry first to replace it.`);
        }
        if (!eligibleOn && b.kind === 'incentive') {
          const days = (await c.query<{ d: number }>('SELECT incentive_eligibility_days AS d FROM tenants WHERE id=$1', [a.tenantId])).rows[0]!.d;
          eligibleOn = addDays(k.joined_on, days);
        }
      }
      const pending = eligibleOn !== null && eligibleOn > today;
      const r = (await c.query(
        `INSERT INTO recruiter_earnings (tenant_id, user_id, kind, amount, earned_on, title, note, created_by, candidate_id, eligible_on, status, approved_by, approved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $11='active' THEN $8::uuid END, CASE WHEN $11='active' THEN now() END) RETURNING id`,
        [a.tenantId, b.userId, b.kind, b.amount, b.earnedOn, b.title, b.note ?? null, a.userId, b.candidateId ?? null, eligibleOn, pending ? 'pending' : 'active'])).rows[0]!;
      await this.audit.record(c, a, 'recruiter.earning_record', 'recruiter_earnings', r.id, null, { userId: b.userId, kind: b.kind, amount: b.amount, earnedOn: b.earnedOn, eligibleOn, status: pending ? 'pending' : 'approved' });
      if (b.userId !== a.userId) {
        await notify(c, { tenantId: a.tenantId, userIds: [b.userId], eventKey: 'recruiter.earning_recorded', title: `New ${b.kind}: ${b.title}`,
          body: pending ? `₹${b.amount}, pending until ${eligibleOn}` : `₹${b.amount}, approved`, data: { earningId: r.id }, dedupeKey: `earning:${r.id}` });
      }
      return this.earning(c, a, r.id);
    });
  }
  /** The company confirms an entry. A pending entry can only be approved once its eligibility date has come. */
  async approveEarning(a: RequestAuth, id: string): Promise<EarningView> {
    return this.db.run(ctxOf(a, 'earning approved'), async (c) => {
      const cur = (await c.query<{ status: string; eligible_on: string | null; user_id: string; title: string; kind: string }>(
        `SELECT status, to_char(eligible_on,'YYYY-MM-DD') AS eligible_on, user_id, title, kind FROM recruiter_earnings WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [a.tenantId, id])).rows[0];
      if (!cur) throw notFound('earning');
      if (cur.status !== 'pending') throw new ApiError('invalid_state', 409, cur.status === 'void' ? 'This entry is void' : 'This entry is already approved');
      const today = await tenantToday(c, a.tenantId);
      if (cur.eligible_on && cur.eligible_on > today) throw new ApiError('invalid_state', 409, `This entry is not eligible until ${cur.eligible_on}`);
      // A placement incentive needs the person to have stayed for the whole eligibility period.
      const gone = (await c.query(
        `SELECT 1 FROM recruiter_earnings e JOIN candidates k ON k.tenant_id=e.tenant_id AND k.id=e.candidate_id
           LEFT JOIN employees emp ON emp.tenant_id=k.tenant_id AND emp.id=k.converted_employee_id
          WHERE e.tenant_id=$1 AND e.id=$2 AND e.kind='incentive' AND e.eligible_on IS NOT NULL
            AND (k.left_on < e.eligible_on OR k.current_stage <> 'joined'
                 OR (emp.employment_status IN ('exited','archived') AND COALESCE(emp.last_working_date, emp.exited_at) < e.eligible_on))`, [a.tenantId, id])).rows[0];
      if (gone) throw new ApiError('invalid_state', 409, 'The person left before completing the eligibility period, so this incentive cannot be approved. Void it with a reason.');
      await c.query(`UPDATE recruiter_earnings SET status='active', approved_by=$3, approved_at=now() WHERE tenant_id=$1 AND id=$2`, [a.tenantId, id, a.userId]);
      await this.audit.record(c, a, 'recruiter.earning_approve', 'recruiter_earnings', id, { status: 'eligible' }, { status: 'approved' });
      if (cur.user_id !== a.userId) {
        await notify(c, { tenantId: a.tenantId, userIds: [cur.user_id], eventKey: 'recruiter.earning_recorded', title: `Approved: ${cur.title}`, body: `Your ${cur.kind} has been approved.`,
          data: { earningId: id }, dedupeKey: `earning-approved:${id}` });
      }
      return this.earning(c, a, id);
    });
  }
  /** The company says an approved entry has been paid. Nothing is paid by this: it only records it. */
  async payEarning(a: RequestAuth, id: string, body: unknown): Promise<EarningView> {
    const b = payEarning.parse(body);
    return this.db.run(ctxOf(a, 'earning marked paid'), async (c) => {
      const cur = (await c.query<{ status: string; user_id: string; title: string; kind: string }>(
        'SELECT status, user_id, title, kind FROM recruiter_earnings WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [a.tenantId, id])).rows[0];
      if (!cur) throw notFound('earning');
      if (cur.status !== 'active') throw new ApiError('invalid_state', 409, cur.status === 'paid' ? 'This entry is already marked as paid' : 'Only an approved entry can be marked as paid');
      if (b.paidOn > (await tenantToday(c, a.tenantId))) throw invalid('paidOn', 'cannot be in the future');
      await c.query(`UPDATE recruiter_earnings SET status='paid', paid_on=$3, paid_by=$4 WHERE tenant_id=$1 AND id=$2`, [a.tenantId, id, b.paidOn, a.userId]);
      await this.audit.record(c, a, 'recruiter.earning_pay', 'recruiter_earnings', id, { status: 'approved' }, { status: 'paid', paidOn: b.paidOn });
      if (cur.user_id !== a.userId) {
        await notify(c, { tenantId: a.tenantId, userIds: [cur.user_id], eventKey: 'recruiter.earning_recorded', title: `Paid: ${cur.title}`, body: `Your ${cur.kind} was marked as paid on ${b.paidOn}.`,
          data: { earningId: id }, dedupeKey: `earning-paid:${id}` });
      }
      return this.earning(c, a, id);
    });
  }
  async voidEarning(a: RequestAuth, id: string, body: unknown): Promise<EarningView> {
    const b = voidEarning.parse(body);
    return this.db.run(ctxOf(a, b.reason), async (c) => {
      const cur = (await c.query<{ status: string }>('SELECT status FROM recruiter_earnings WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [a.tenantId, id])).rows[0];
      if (!cur) throw notFound('earning');
      if (cur.status === 'void') throw new ApiError('invalid_state', 409, 'This entry is already void');
      await c.query(`UPDATE recruiter_earnings SET status='void', void_reason=$3 WHERE tenant_id=$1 AND id=$2`, [a.tenantId, id, b.reason]);
      await this.audit.record(c, a, 'recruiter.earning_void', 'recruiter_earnings', id, { status: cur.status }, { status: 'void' }, b.reason);
      return this.earning(c, a, id);
    });
  }

  // ---- my tasks -----------------------------------------------------------------------------------------------------
  /**
   * One list of what is on the caller's plate: their own to-dos, follow-ups on their candidates, interviews of their
   * candidates in the coming week, and checklist tasks assigned to them. Open items first, by due time.
   */
  async myTasks(a: RequestAuth, show: 'open' | 'done' = 'open'): Promise<MyTaskItem[]> {
    const done = show === 'done';
    return this.db.run(ctxOf(a), async (c) => {
      const now = Date.now();
      const items: MyTaskItem[] = [];
      for (const r of (await c.query(
        `SELECT t.id, t.title, t.notes, t.due_at, t.priority, t.completed_at, t.candidate_id, k.first_name, t.assigned_by, ${PERSON('t.assigned_by')} AS assigner, t.started_at, t.employee_id, t.bonus_amount::text AS bonus_amount,
                (SELECT f.original_filename FROM stored_files f WHERE f.tenant_id=t.tenant_id AND f.id=t.completion_file_id AND f.status='clean') AS attachment_name FROM user_tasks t
           LEFT JOIN candidates k ON k.tenant_id=t.tenant_id AND k.id=t.candidate_id
          WHERE t.tenant_id=$1 AND t.owner_user_id=$2 AND t.cancelled_at IS NULL AND ${done ? `t.completed_at > now() - interval '30 days'` : 't.completed_at IS NULL'}
          ORDER BY t.due_at NULLS LAST, t.created_at LIMIT 300`, [a.tenantId, a.userId])).rows) {
        items.push({ source: 'task', id: r.id, title: r.title, detail: r.notes ?? (r.first_name ? `About ${r.first_name}` : null), dueAt: iso(r.due_at), overdue: false, priority: r.priority,
          href: r.candidate_id ? `/recruitment/candidates/${r.candidate_id}` : r.employee_id ? `/employees/${r.employee_id}` : null, done: !!r.completed_at, completable: true,
          assignedBy: r.assigned_by ? (r.assigner ?? 'Your company') : null, inProgress: !!r.assigned_by && !!r.started_at && !r.completed_at, attachmentName: r.attachment_name ?? null, bonusAmount: r.bonus_amount ?? null });
      }
      if (hasPermission(a, 'candidate.read')) {
        for (const r of (await c.query(
          `SELECT f.id, f.body, f.due_at, f.completed_at, k.id AS candidate_id, trim(k.first_name || ' ' || COALESCE(k.last_name,'')) AS name, k.phone_normalized AS phone
             FROM candidate_activities f JOIN candidates k ON k.tenant_id=f.tenant_id AND k.id=f.candidate_id
            WHERE f.tenant_id=$1 AND f.activity_type='follow_up' AND (k.recruiter_user_id=$2 OR f.created_by=$2) AND k.archived_at IS NULL
              AND ${done ? `f.completed_at > now() - interval '30 days'` : `f.completed_at IS NULL AND k.current_stage NOT IN ('joined','rejected','withdrawn')`}
            ORDER BY f.due_at LIMIT 300`, [a.tenantId, a.userId])).rows) {
          items.push({ source: 'follow_up', id: r.id, title: `Follow up with ${r.name}`, detail: [r.body, r.phone].filter(Boolean).join(' · '), dueAt: iso(r.due_at), overdue: false,
            priority: 'normal', href: `/recruitment/candidates/${r.candidate_id}`, done: !!r.completed_at, completable: true, assignedBy: null, inProgress: false });
        }
        if (!done) {
          for (const r of (await c.query(`${INTERVIEW} WHERE i.tenant_id=$1 AND k.recruiter_user_id=$2 AND i.status='scheduled'
               AND i.scheduled_at > now() - interval '1 day' AND i.scheduled_at < now() + interval '7 days' ORDER BY i.scheduled_at LIMIT 100`, [a.tenantId, a.userId])).rows) {
            const v = interviewView(r);
            items.push({ source: 'interview', id: v.id, title: `${v.roundName}: ${v.candidateName}`, detail: [v.jobTitle, v.clientName, v.mode.replace('_', ' ')].filter(Boolean).join(' · '),
              dueAt: v.scheduledAt, overdue: false, priority: 'high', href: `/recruitment/candidates/${v.candidateId}`, done: false, completable: false, assignedBy: null, inProgress: false });
          }
        }
      }
      for (const r of (await c.query(
        `SELECT t.id, t.title, to_char(t.due_date,'YYYY-MM-DD') AS due_date, t.status, t.phase, t.employee_id, trim(e.first_name || ' ' || COALESCE(e.last_name,'')) AS name FROM onboarding_tasks t
           JOIN employees e ON e.tenant_id=t.tenant_id AND e.id=t.employee_id
          WHERE t.tenant_id=$1 AND t.owner_user_id=$2 AND ${done ? `t.status IN ('done','waived') AND t.completed_at > now() - interval '30 days'` : `t.status IN ('pending','in_progress')`}
          ORDER BY t.due_date NULLS LAST LIMIT 200`, [a.tenantId, a.userId])).rows) {
        items.push({ source: 'checklist', id: r.id, title: r.title, detail: `${r.phase === 'offboarding' ? 'Exit' : 'Onboarding'} · ${r.name}`, dueAt: r.due_date ? `${r.due_date}T12:30:00.000Z` : null,   // end of the working day in India
          overdue: false, priority: 'normal', href: `/employees/${r.employee_id}?tab=onboarding`, done: ['done', 'waived'].includes(r.status), completable: false, assignedBy: null, inProgress: false });
      }
      for (const i of items) i.overdue = !i.done && i.source !== 'interview' && !!i.dueAt && Date.parse(i.dueAt) < now;
      return items.sort((x, y) => (x.dueAt ?? '9999').localeCompare(y.dueAt ?? '9999'));
    });
  }
  async addTask(a: RequestAuth, body: unknown): Promise<MyTaskItem> {
    const b = createUserTask.parse(body);
    return this.db.run(ctxOf(a), async (c) => {
      if (b.candidateId && !(await c.query('SELECT 1 FROM candidates WHERE tenant_id=$1 AND id=$2', [a.tenantId, b.candidateId])).rows[0]) throw invalid('candidateId', 'unknown candidate');
      const open = (await c.query<{ n: number }>('SELECT count(*)::int n FROM user_tasks WHERE tenant_id=$1 AND owner_user_id=$2 AND completed_at IS NULL AND cancelled_at IS NULL', [a.tenantId, a.userId])).rows[0]!.n;
      if (open >= 500) throw new ApiError('conflict', 409, 'You have 500 open tasks. Complete some before adding more.');
      const r = (await c.query(
        'INSERT INTO user_tasks (tenant_id, owner_user_id, title, notes, due_at, priority, candidate_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, title, notes, due_at, priority',
        [a.tenantId, a.userId, b.title, b.notes ?? null, b.dueAt ?? null, b.priority, b.candidateId ?? null])).rows[0]!;
      return { source: 'task', id: r.id, title: r.title, detail: r.notes, dueAt: iso(r.due_at), overdue: false, priority: r.priority, href: b.candidateId ? `/recruitment/candidates/${b.candidateId}` : null, done: false, completable: true, assignedBy: null, inProgress: false };
    });
  }
  /** Your own tasks only: someone else's task reads as not found. A finishing note can go with a task someone gave you. */
  async setTaskDone(a: RequestAuth, id: string, done: boolean, body?: unknown): Promise<void> {
    const note = done ? completeTask.parse(body ?? {}).note ?? null : null;
    await this.db.run(ctxOf(a), async (c) => {
      const cur = (await c.query('SELECT title, assigned_by, completed_at, bonus_amount::text AS bonus_amount FROM user_tasks WHERE tenant_id=$1 AND id=$2 AND owner_user_id=$3 AND cancelled_at IS NULL FOR UPDATE', [a.tenantId, id, a.userId])).rows[0];
      if (!cur) throw notFound('task');
      const bonus = cur.assigned_by && cur.assigned_by !== a.userId ? (cur.bonus_amount as string | null) : null;
      // A task that carries a bonus is finished with a note: that note is the evidence the approver reads.
      if (done && !cur.completed_at && bonus && !note) throw invalid('note', 'This task carries a bonus: say what you did when you mark it done.');
      await c.query(`UPDATE user_tasks SET completed_at=${done ? 'COALESCE(completed_at, now())' : 'NULL'}, completion_note=${done ? 'COALESCE($3, completion_note)' : 'NULL'} WHERE tenant_id=$1 AND id=$2`,
        done ? [a.tenantId, id, note] : [a.tenantId, id]);
      // Whoever gave the task hears once that it is finished.
      if (done && !cur.completed_at && cur.assigned_by && cur.assigned_by !== a.userId) {
        await notify(c, { tenantId: a.tenantId, userIds: [cur.assigned_by], eventKey: 'task.completed', title: `Done: ${cur.title}`, body: note ?? 'A task you gave has been completed.',
          data: { taskId: id }, dedupeKey: `task-completed:${id}` });
      }
      if (done && !cur.completed_at && bonus) {
        const today = await tenantToday(c, a.tenantId);
        const e = (await c.query<{ id: string }>(
          `INSERT INTO recruiter_earnings (tenant_id, user_id, kind, amount, earned_on, title, note, created_by, eligible_on, status, source, task_id)
           VALUES ($1,$2,'bonus',$3,$4,$5,$6,$7,$4,'pending','task',$8)
           ON CONFLICT (tenant_id, task_id) WHERE task_id IS NOT NULL AND status <> 'void' DO NOTHING RETURNING id`,
          [a.tenantId, a.userId, bonus, today, `Task bonus: ${cur.title}`.slice(0, 150), note, cur.assigned_by, id])).rows[0];
        if (e) await this.audit.record(c, a, 'recruiter.earning_record', 'recruiter_earnings', e.id, null, { userId: a.userId, kind: 'bonus', amount: bonus, source: 'task', taskId: id, status: 'eligible' });
      }
      // Reopened before anyone approved it: the bonus goes with it, and comes back when the task is finished again.
      if (!done && cur.completed_at) {
        await c.query(`UPDATE recruiter_earnings SET status='void', void_reason='The task was reopened' WHERE tenant_id=$1 AND task_id=$2 AND status='pending'`, [a.tenantId, id]);
      }
    });
  }
  /** "I am working on it", for a task someone gave you. */
  async startTask(a: RequestAuth, id: string): Promise<void> {
    await this.db.run(ctxOf(a), async (c) => {
      const r = await c.query('UPDATE user_tasks SET started_at=COALESCE(started_at, now()) WHERE tenant_id=$1 AND id=$2 AND owner_user_id=$3 AND completed_at IS NULL AND cancelled_at IS NULL', [a.tenantId, id, a.userId]);
      if (!r.rowCount) throw notFound('task');
    });
  }
  async removeTask(a: RequestAuth, id: string): Promise<void> {
    await this.db.run(ctxOf(a), async (c) => {
      const cur = (await c.query('SELECT assigned_by FROM user_tasks WHERE tenant_id=$1 AND id=$2 AND owner_user_id=$3 AND cancelled_at IS NULL FOR UPDATE', [a.tenantId, id, a.userId])).rows[0];
      if (!cur) throw notFound('task');
      if (cur.assigned_by && cur.assigned_by !== a.userId) throw new ApiError('conflict', 409, 'This task was given to you, so it cannot be deleted. Mark it done, or ask the person who gave it to cancel it.');
      await c.query('DELETE FROM user_tasks WHERE tenant_id=$1 AND id=$2', [a.tenantId, id]);
    });
  }

  // ---- tasks given to other people ----------------------------------------------------------------------------------
  /** Whom the caller may give a task to: every active member of the company except themselves. */
  async assignees(a: RequestAuth): Promise<TaskAssignee[]> {
    return this.db.run(ctxOf(a), (c) => this.reachable(c, a));
  }
  /** The rule for every role that may give tasks: the company's own where it set one, else the built-in rule. */
  private async rulesFor(c: PoolClient, a: RequestAuth): Promise<TaskRuleView[]> {
    const roles = (await c.query<{ role_key: string; name: string }>(
      `SELECT r.role_key, r.name FROM roles r WHERE r.tenant_id=$1
          AND EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.tenant_id=r.tenant_id AND rp.role_id=r.id AND rp.permission_key='task.assign') ORDER BY r.name`, [a.tenantId])).rows;
    const own = new Map((await c.query<{ role_key: string; reach: TaskRuleView['reach']; up_to: TaskRuleView['upTo'] }>(
      'SELECT role_key, reach, up_to FROM task_assign_rules WHERE tenant_id=$1', [a.tenantId])).rows.map((r) => [r.role_key, r]));
    return roles.map((r) => {
      const locked = r.role_key === 'company_admin';
      const set = locked ? undefined : own.get(r.role_key);
      const base = TASK_RULE_DEFAULT[r.role_key] ?? TASK_RULE_FALLBACK;
      return { roleKey: r.role_key, roleName: r.name, level: TASK_ROLE_LEVEL[r.role_key] ?? 1, reach: set?.reach ?? base.reach, upTo: set?.up_to ?? base.upTo, custom: !!set, locked };
    }).sort((x, y) => y.level - x.level || x.roleName.localeCompare(y.roleName));
  }
  /**
   * Everyone the caller may give a task to. Each of the caller's roles that may give tasks has a rule: who it reaches
   * (everyone, its branches, its own team) and how senior the other person may be. One role allowing it is enough.
   * "Team" is the people who report to the caller, directly or through others, and the people in the caller's department.
   */
  private async reachable(c: PoolClient, a: RequestAuth): Promise<TaskAssignee[]> {
    const rules = await this.rulesFor(c, a);
    const rows = (await c.query<{ user_id: string; name: string; employee_id: string | null; branch_id: string | null; department_id: string | null; manager_id: string | null; roles: string[] }>(
      `SELECT m.user_id, ${PERSON('m.user_id')} AS name, e.id AS employee_id, e.branch_id, e.department_id, e.manager_id,
              COALESCE((SELECT array_agg(r.role_key) FROM membership_roles mr JOIN roles r ON r.tenant_id=mr.tenant_id AND r.id=mr.role_id
                         WHERE mr.tenant_id=m.tenant_id AND mr.user_id=m.user_id), '{}') AS roles
         FROM tenant_memberships m
         LEFT JOIN employees e ON e.tenant_id=m.tenant_id AND e.user_id=m.user_id AND e.employment_status NOT IN ('exited', 'archived')
        WHERE m.tenant_id=$1 AND m.status='active' LIMIT 10000`, [a.tenantId])).rows;
    type Person = { userId: string; name: string; roles: string[]; jobs: Array<{ id: string; branch: string | null; department: string | null; manager: string | null }> };
    const people = new Map<string, Person>();
    for (const r of rows) {
      const p = people.get(r.user_id) ?? { userId: r.user_id, name: r.name, roles: r.roles ?? [], jobs: [] };
      if (r.employee_id) p.jobs.push({ id: r.employee_id, branch: r.branch_id, department: r.department_id, manager: r.manager_id });
      people.set(r.user_id, p);
    }
    const me = people.get(a.userId);
    if (!me) return [];
    const mine = rules.filter((r) => me.roles.includes(r.roleKey) && r.reach !== 'none');
    if (mine.length === 0) return [];
    const myJobs = new Set(me.jobs.map((j) => j.id)); const myDepartments = new Set(me.jobs.map((j) => j.department).filter((d): d is string => !!d));
    const reports = a.teamEmployeeIds ?? new Set<string>();
    // A team lead reaches the team they lead, whichever department they sit in themselves.
    if (myJobs.size) for (const d of (await c.query<{ id: string }>('SELECT id FROM departments WHERE tenant_id=$1 AND lead_employee_id = ANY($2::uuid[])', [a.tenantId, [...myJobs]])).rows) myDepartments.add(d.id);
    const inBranch = (p: Person) => a.branchScope.mode === 'all' || p.jobs.some((j) => !!j.branch && (a.branchScope as { branchIds: ReadonlySet<string> }).branchIds.has(j.branch));
    const inTeam = (p: Person) => p.jobs.some((j) => reports.has(j.id) || (!!j.manager && myJobs.has(j.manager)) || (!!j.department && myDepartments.has(j.department)));
    const out: TaskAssignee[] = [];
    for (const p of people.values()) {
      if (p.userId === a.userId) continue;
      const level = taskLevelOf(p.roles);
      const ok = mine.some((r) => (r.upTo === 'anyone' || (r.upTo === 'same_or_below' ? level <= r.level : level < r.level))
        && (r.reach === 'everyone' || (r.reach === 'branch' ? inBranch(p) : inTeam(p))));
      if (ok) out.push({ userId: p.userId, name: p.name, level });
    }
    return out.sort((x, y) => x.name.localeCompare(y.name));
  }
  async taskRules(a: RequestAuth): Promise<TaskRuleView[]> {
    return this.db.run(ctxOf(a), (c) => this.rulesFor(c, a));
  }
  /** A company administrator decides who a role can give tasks to. Tasks already given are not touched. */
  async setTaskRule(a: RequestAuth, roleKey: string, body: unknown): Promise<TaskRuleView[]> {
    const b = setTaskRule.parse(body);
    return this.db.run(ctxOf(a, 'task rule changed'), async (c) => {
      const cur = (await this.rulesFor(c, a)).find((r) => r.roleKey === roleKey);
      if (!cur) throw notFound('role that can give tasks');
      if (cur.locked) throw new ApiError('invalid_state', 409, 'A company administrator can always give a task to anyone.');
      await c.query(
        `INSERT INTO task_assign_rules (tenant_id, role_key, reach, up_to, updated_by) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (tenant_id, role_key) DO UPDATE SET reach=EXCLUDED.reach, up_to=EXCLUDED.up_to, updated_by=EXCLUDED.updated_by`, [a.tenantId, roleKey, b.reach, b.upTo, a.userId]);
      await this.audit.record(c, a, 'task.rule_set', 'task_assign_rules', null, { roleKey, reach: cur.reach, upTo: cur.upTo }, { roleKey, reach: b.reach, upTo: b.upTo });
      return this.rulesFor(c, a);
    });
  }
  /**
   * Given tasks: the open ones, and those finished or cancelled in the last 30 days. Everyone who gives tasks sees
   * their own; someone who manages all tasks may ask for the whole company's.
   */
  async assignedTasks(a: RequestAuth, query: unknown = {}): Promise<AssignedTaskView[]> {
    const q = assignedTaskQuery.parse(query);
    if (q.scope === 'all' && !hasPermission(a, 'task.manage_all')) throw forbidden('You can only see the tasks you gave');
    const params: unknown[] = [a.tenantId]; const where = ['t.tenant_id=$1', 't.assigned_by IS NOT NULL'];
    const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
    if (q.scope === 'mine') where.push(`t.assigned_by=${add(a.userId)}`);
    if (q.userId) where.push(`t.owner_user_id=${add(q.userId)}`);
    if (q.departmentId) where.push(`EXISTS (SELECT 1 FROM employees de WHERE de.tenant_id=t.tenant_id AND de.user_id=t.owner_user_id AND de.department_id=${add(q.departmentId)})`);
    const live = 't.completed_at IS NULL AND t.cancelled_at IS NULL';
    where.push(q.status === 'done' ? `t.completed_at > now() - interval '30 days'` : q.status === 'cancelled' ? `t.cancelled_at > now() - interval '30 days'`
      : q.status === 'overdue' ? `${live} AND t.due_at < now()` : q.status === 'in_progress' ? `${live} AND t.started_at IS NOT NULL` : q.status === 'open' ? live
        : `(${live} OR t.completed_at > now() - interval '30 days' OR t.cancelled_at > now() - interval '30 days')`);
    return this.db.run(ctxOf(a), async (c) => (await c.query(
      `${ASSIGNED} WHERE ${where.join(' AND ')} ORDER BY (t.completed_at IS NOT NULL OR t.cancelled_at IS NOT NULL), t.due_at NULLS LAST, t.assigned_at DESC LIMIT 500`, params)).rows.map(assignedView));
  }
  async assignTask(a: RequestAuth, body: unknown): Promise<AssignedTaskView> {
    const b = assignTask.parse(body);
    return this.db.run(ctxOf(a, 'task assigned'), async (c) => {
      await this.assertAssignee(c, a, b.userId);
      if (b.candidateId && !(await c.query('SELECT 1 FROM candidates WHERE tenant_id=$1 AND id=$2', [a.tenantId, b.candidateId])).rows[0]) throw invalid('candidateId', 'unknown candidate');
      if (b.employeeId) {
        const e = (await c.query<{ branch_id: string | null }>('SELECT branch_id FROM employees WHERE tenant_id=$1 AND id=$2', [a.tenantId, b.employeeId])).rows[0];
        if (!e || (a.branchScope.mode === 'listed' && (!e.branch_id || !a.branchScope.branchIds.has(e.branch_id)))) throw invalid('employeeId', 'unknown employee');
      }
      // Promising money is for the people who manage earnings; it is recorded, and approved, like any other bonus.
      if (b.bonusAmount && !hasPermission(a, 'recruiter.manage_performance')) throw forbidden('Only someone who manages earnings can attach a bonus to a task');
      const id = (await c.query<{ id: string }>(
        'INSERT INTO user_tasks (tenant_id, owner_user_id, title, notes, due_at, priority, assigned_by, assigned_at, candidate_id, employee_id, bonus_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8,$9,$10) RETURNING id',
        [a.tenantId, b.userId, b.title, b.notes ?? null, b.dueAt ?? null, b.priority, a.userId, b.candidateId ?? null, b.employeeId ?? null, b.bonusAmount ?? null])).rows[0]!.id;
      await this.audit.record(c, a, 'task.assign', 'user_tasks', id, null, { userId: b.userId, dueAt: b.dueAt ?? null, priority: b.priority });
      await notify(c, { tenantId: a.tenantId, userIds: [b.userId], eventKey: 'task.assigned', title: `New task: ${b.title}`, body: dueText(b.dueAt), data: { taskId: id }, dedupeKey: `task-assigned:${id}:${b.userId}` });
      return assignedView((await c.query(`${ASSIGNED} WHERE t.tenant_id=$1 AND t.id=$2`, [a.tenantId, id])).rows[0]!);
    });
  }
  private async assertAssignee(c: PoolClient, a: RequestAuth, userId: string): Promise<void> {
    if (userId === a.userId) throw invalid('userId', 'add your own to-do under My tasks');
    await this.assertMember(c, a, userId);
    if (!(await this.reachable(c, a)).some((p) => p.userId === userId)) {
      throw invalid('userId', 'Your role does not let you give a task to this person. A company administrator decides who can give tasks to whom.');
    }
    const open = (await c.query<{ n: number }>('SELECT count(*)::int n FROM user_tasks WHERE tenant_id=$1 AND owner_user_id=$2 AND completed_at IS NULL AND cancelled_at IS NULL', [a.tenantId, userId])).rows[0]!.n;
    if (open >= 500) throw new ApiError('conflict', 409, 'That person already has 500 open tasks.');
  }
  /** A given task the caller may change: one they gave, or any if they manage all tasks. Locked for the change. */
  private async givenTask(c: PoolClient, a: RequestAuth, id: string): Promise<Row> {
    const cur = (await c.query('SELECT * FROM user_tasks WHERE tenant_id=$1 AND id=$2 AND assigned_by IS NOT NULL FOR UPDATE', [a.tenantId, id])).rows[0];
    if (!cur || (cur.assigned_by !== a.userId && !hasPermission(a, 'task.manage_all'))) throw notFound('task');
    if (cur.completed_at) throw new ApiError('invalid_state', 409, 'This task is already done.');
    if (cur.cancelled_at) throw new ApiError('invalid_state', 409, 'This task was cancelled.');
    return cur;
  }
  /** Change the wording, the date or the priority, or hand the task to someone else. The people concerned are told. */
  async updateAssignedTask(a: RequestAuth, id: string, body: unknown): Promise<AssignedTaskView> {
    const b = updateAssignedTask.parse(body);
    return this.db.run(ctxOf(a, 'task changed'), async (c) => {
      const cur = await this.givenTask(c, a, id);
      const owner = b.userId ?? (cur.owner_user_id as string);
      const moved = owner !== cur.owner_user_id;
      if (moved) await this.assertAssignee(c, a, owner);
      const due = 'dueAt' in b ? (b.dueAt ?? null) : (cur.due_at as Date | null);
      const title = b.title ?? (cur.title as string);
      await c.query(
        `UPDATE user_tasks SET owner_user_id=$3, title=$4, notes=CASE WHEN $5::boolean THEN $6 ELSE notes END, due_at=$7, priority=COALESCE($8, priority),
           started_at=CASE WHEN $9::boolean THEN NULL ELSE started_at END WHERE tenant_id=$1 AND id=$2`,
        [a.tenantId, id, owner, title, 'notes' in b, b.notes ?? null, due, b.priority ?? null, moved]);
      await this.audit.record(c, a, moved ? 'task.reassign' : 'task.update', 'user_tasks', id, { userId: cur.owner_user_id, dueAt: iso(cur.due_at), priority: cur.priority }, { userId: owner, fields: Object.keys(b) });
      const stamp = Date.now();
      if (moved) {
        await notify(c, { tenantId: a.tenantId, userIds: [cur.owner_user_id as string], eventKey: 'task.cancelled', title: `No longer yours: ${cur.title}`, body: 'This task was given to someone else.', data: { taskId: id }, dedupeKey: `task-moved:${id}:${stamp}` });
        await notify(c, { tenantId: a.tenantId, userIds: [owner], eventKey: 'task.assigned', title: `New task: ${title}`, body: dueText(due), data: { taskId: id }, dedupeKey: `task-assigned:${id}:${owner}:${stamp}` });
      } else if (iso(cur.due_at) !== (due ? new Date(due).toISOString() : null) || title !== cur.title || (b.priority && b.priority !== cur.priority)) {
        await notify(c, { tenantId: a.tenantId, userIds: [owner], eventKey: 'task.changed', title: `Task changed: ${title}`, body: dueText(due) ?? 'No due date', data: { taskId: id }, dedupeKey: `task-changed:${id}:${stamp}` });
      }
      return assignedView((await c.query(`${ASSIGNED} WHERE t.tenant_id=$1 AND t.id=$2`, [a.tenantId, id])).rows[0]!);
    });
  }
  /** Calls a given task off, with a reason. It leaves the person's list and stays on record as cancelled. */
  async cancelTask(a: RequestAuth, id: string, body: unknown): Promise<AssignedTaskView> {
    const b = cancelTask.parse(body);
    return this.db.run(ctxOf(a, b.reason), async (c) => {
      const cur = await this.givenTask(c, a, id);
      await c.query('UPDATE user_tasks SET cancelled_at=now(), cancelled_by=$3, cancel_reason=$4 WHERE tenant_id=$1 AND id=$2', [a.tenantId, id, a.userId, b.reason]);
      await this.audit.record(c, a, 'task.cancel', 'user_tasks', id, { userId: cur.owner_user_id }, { status: 'cancelled' }, b.reason);
      await notify(c, { tenantId: a.tenantId, userIds: [cur.owner_user_id as string], eventKey: 'task.cancelled', title: `Cancelled: ${cur.title}`, body: b.reason, data: { taskId: id }, dedupeKey: `task-cancelled:${id}` });
      return assignedView((await c.query(`${ASSIGNED} WHERE t.tenant_id=$1 AND t.id=$2`, [a.tenantId, id])).rows[0]!);
    });
  }

  // ---- the company's incentive rules --------------------------------------------------------------------------------
  private async rules(c: PoolClient, a: RequestAuth): Promise<IncentiveRules> {
    const days = (await c.query<{ d: number }>('SELECT incentive_eligibility_days AS d FROM tenants WHERE id=$1', [a.tenantId])).rows[0]!.d;
    const p = (await c.query<{ status: 'draft' | 'active' | 'retired'; enabled: boolean; amount: string; applies_to: 'client' | 'in_house' | 'both'; effective_from: string; effective_to: string | null }>(
      `SELECT status, enabled, amount::text AS amount, applies_to, to_char(effective_from,'YYYY-MM-DD') AS effective_from, to_char(effective_to,'YYYY-MM-DD') AS effective_to FROM recruiter_incentive_policy WHERE tenant_id=$1`, [a.tenantId])).rows[0];
    return { eligibilityDays: days, auto: p ? { status: p.status, enabled: p.enabled, amount: p.amount, appliesTo: p.applies_to, effectiveFrom: p.effective_from, effectiveTo: p.effective_to } : null };
  }
  async incentiveRules(a: RequestAuth): Promise<IncentiveRules> {
    return this.db.run(ctxOf(a), (c) => this.rules(c, a));
  }
  /**
   * The eligibility period and the fixed incentive per closure. Both apply to closures from now on: an entry already
   * recorded keeps its amount and its eligibility date.
   */
  async setIncentiveRules(a: RequestAuth, body: unknown): Promise<IncentiveRules> {
    const b = setIncentiveRules.parse(body);
    return this.db.run(ctxOf(a, 'incentive rules changed'), async (c) => {
      await c.query('SELECT 1 FROM tenants WHERE id=$1 FOR UPDATE', [a.tenantId]);
      const before = await this.rules(c, a);
      if (b.eligibilityDays !== undefined) await c.query('UPDATE tenants SET incentive_eligibility_days=$2 WHERE id=$1', [a.tenantId, b.eligibilityDays]);
      if (b.auto) {
        const status = b.auto.status ?? (b.auto.enabled ? 'active' : 'draft');
        await c.query(
          `INSERT INTO recruiter_incentive_policy (tenant_id, enabled, amount, applies_to, effective_from, updated_by, effective_to, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (tenant_id) DO UPDATE SET enabled=EXCLUDED.enabled, amount=EXCLUDED.amount, applies_to=EXCLUDED.applies_to, effective_from=EXCLUDED.effective_from, updated_by=EXCLUDED.updated_by,
             effective_to=EXCLUDED.effective_to, status=EXCLUDED.status`,
          [a.tenantId, status === 'active', b.auto.amount, b.auto.appliesTo, b.auto.effectiveFrom, a.userId, b.auto.effectiveTo ?? null, status]);
      }
      const after = await this.rules(c, a);
      await this.audit.record(c, a, 'recruiter.incentive_rule_set', 'tenants', a.tenantId, before, after);
      return after;
    });
  }
  /** What the saved policy would have recorded over the last 90 days, so it can be checked before it is made active. */
  async incentivePreview(a: RequestAuth): Promise<IncentivePreview | null> {
    return this.db.run(ctxOf(a), async (c) => {
      const p = (await this.rules(c, a)).auto;
      if (!p) return null;
      const days = 90;
      const n = (await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM (
           SELECT k.id, k.converted_employee_id, (max(h.changed_at) AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date AS d
             FROM candidates k JOIN candidate_stage_history h ON h.tenant_id=k.tenant_id AND h.candidate_id=k.id AND h.to_stage='joined'
            WHERE k.tenant_id=$1 AND k.current_stage='joined' AND k.recruiter_user_id IS NOT NULL GROUP BY k.id) x
          WHERE d > (now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date - $2::int
            AND ($3 = 'both' OR ($3 = 'in_house') = (x.converted_employee_id IS NOT NULL))`, [a.tenantId, days, p.appliesTo])).rows[0]!.n;
      return { days, closures: n, total: ((n * Math.round(Number(p.amount) * 100)) / 100).toFixed(2) };
    });
  }

  // ---- bonus and reward rules ---------------------------------------------------------------------------------------
  private async ruleViews(c: PoolClient, a: RequestAuth, id?: string): Promise<RewardRuleView[]> {
    const rows = (await c.query<{ id: string; name: string; kind: 'bonus' | 'reward'; period: Period; threshold: number; amount: string; status: 'draft' | 'active' | 'retired'; effective_from: string }>(
      `SELECT id, name, kind, period, threshold, amount::text AS amount, status, to_char(effective_from,'YYYY-MM-DD') AS effective_from FROM recruiter_reward_rules
        WHERE tenant_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY (status='retired'), created_at DESC LIMIT 100`, [a.tenantId, id ?? null])).rows;
    if (rows.length === 0) return [];
    const fy = (await c.query<{ fy: number }>('SELECT fiscal_year_start_month AS fy FROM tenants WHERE id=$1', [a.tenantId])).rows[0]!.fy;
    const today = await tenantToday(c, a.tenantId);
    const out: RewardRuleView[] = [];
    for (const r of rows) {
      const { from, to } = periodRange(today, r.period, fy);
      const n = (await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM (
           SELECT x.u FROM (
             SELECT k.recruiter_user_id AS u, (max(h.changed_at) AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date AS d
               FROM candidates k JOIN candidate_stage_history h ON h.tenant_id=k.tenant_id AND h.candidate_id=k.id AND h.to_stage='joined'
              WHERE k.tenant_id=$1 AND k.current_stage='joined' AND k.recruiter_user_id IS NOT NULL GROUP BY k.id, k.recruiter_user_id) x
            WHERE x.d BETWEEN $2::date AND $3::date GROUP BY x.u HAVING count(*) >= $4) y`, [a.tenantId, from, to, r.threshold])).rows[0]!.n;
      out.push({ id: r.id, name: r.name, kind: r.kind, period: r.period, threshold: r.threshold, amount: r.amount, status: r.status, effectiveFrom: r.effective_from, qualifyNow: n, periodFrom: from, periodTo: to });
    }
    return out;
  }
  async rewardRules(a: RequestAuth): Promise<RewardRuleView[]> {
    return this.db.run(ctxOf(a), (c) => this.ruleViews(c, a));
  }
  async saveRewardRule(a: RequestAuth, body: unknown): Promise<RewardRuleView> {
    const b = saveRewardRule.parse(body);
    return this.db.run(ctxOf(a, 'reward rule created'), async (c) => {
      const n = (await c.query<{ n: number }>(`SELECT count(*)::int n FROM recruiter_reward_rules WHERE tenant_id=$1 AND status<>'retired'`, [a.tenantId])).rows[0]!.n;
      if (n >= 50) throw new ApiError('conflict', 409, 'You have 50 rules that are not retired. Retire some before adding more.');
      const id = (await c.query<{ id: string }>(
        `INSERT INTO recruiter_reward_rules (tenant_id, name, kind, period, threshold, amount, status, effective_from, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id`,
        [a.tenantId, b.name, b.kind, b.period, b.threshold, b.amount, b.status, b.effectiveFrom, a.userId])).rows[0]!.id;
      await this.audit.record(c, a, 'recruiter.reward_rule_create', 'recruiter_reward_rules', id, null, b);
      return (await this.ruleViews(c, a, id))[0]!;
    });
  }
  /** A draft can be changed freely. A live rule keeps its terms and can only be retired; a retired rule can go live again. */
  async updateRewardRule(a: RequestAuth, id: string, body: unknown): Promise<RewardRuleView> {
    const b = updateRewardRule.parse(body);
    return this.db.run(ctxOf(a, 'reward rule changed'), async (c) => {
      const cur = (await c.query<{ status: string }>('SELECT status FROM recruiter_reward_rules WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [a.tenantId, id])).rows[0];
      if (!cur) throw notFound('rule');
      const terms = Object.keys(b).filter((k) => k !== 'status');
      if (cur.status !== 'draft' && terms.length) throw new ApiError('invalid_state', 409, 'Only a draft can be reworded. Retire this rule and write a new one.');
      if (b.status === 'draft' && cur.status !== 'draft') throw new ApiError('invalid_state', 409, 'A rule that has been live cannot go back to a draft. Retire it instead.');
      await c.query(
        `UPDATE recruiter_reward_rules SET name=COALESCE($3,name), kind=COALESCE($4,kind), period=COALESCE($5,period), threshold=COALESCE($6,threshold), amount=COALESCE($7,amount),
           effective_from=COALESCE($8,effective_from), status=COALESCE($9,status), updated_by=$10 WHERE tenant_id=$1 AND id=$2`,
        [a.tenantId, id, b.name ?? null, b.kind ?? null, b.period ?? null, b.threshold ?? null, b.amount ?? null, b.effectiveFrom ?? null, b.status ?? null, a.userId]);
      await this.audit.record(c, a, 'recruiter.reward_rule_update', 'recruiter_reward_rules', id, { status: cur.status }, b);
      return (await this.ruleViews(c, a, id))[0]!;
    });
  }
}
