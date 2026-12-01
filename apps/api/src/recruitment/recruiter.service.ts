import { Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { hasPermission } from '@humantech/authz';
import {
  EarningView, InterviewView, MyTaskItem, PerformanceView, Period, PlacementView, RecruiterView, TargetView,
  createUserTask, interviewListQuery, performanceQuery, recordEarning, scheduleInterview, setTarget, updateInterview, voidEarning,
} from '@humantech/contracts';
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
const EARNING = `SELECT id, user_id, kind, amount::text AS amount, currency, to_char(earned_on,'YYYY-MM-DD') AS earned_on, title, note, status, void_reason, created_at FROM recruiter_earnings`;
const earningView = (r: Row): EarningView => ({
  id: r.id as string, userId: r.user_id as string, kind: r.kind as string, amount: r.amount as string, currency: (r.currency as string).trim(), earnedOn: r.earned_on as string,
  title: r.title as string, note: s(r.note), status: r.status as string, voidReason: s(r.void_reason), createdAt: (r.created_at as Date).toISOString(),
});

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
    return this.db.run(ctxOf(a), async (c) => (await c.query(
      `SELECT k.id, k.candidate_code, trim(k.first_name || ' ' || COALESCE(k.last_name,'')) AS name, k.role_title, k.job_requirement_id, j.title AS job_title,
              cl.name AS client_name, k.recruiter_user_id, k.converted_employee_id, to_char(h.joined_on,'YYYY-MM-DD') AS joined_on
         FROM candidates k
         JOIN LATERAL (SELECT (max(changed_at) AT TIME ZONE (SELECT timezone FROM tenants WHERE id=k.tenant_id))::date AS joined_on
                         FROM candidate_stage_history WHERE tenant_id=k.tenant_id AND candidate_id=k.id AND to_stage='joined') h ON true
         LEFT JOIN job_requirements j ON j.tenant_id=k.tenant_id AND j.id=k.job_requirement_id
         LEFT JOIN clients cl ON cl.tenant_id=k.tenant_id AND cl.id=COALESCE(k.client_id, j.client_id)
        WHERE ${where.join(' AND ')} ORDER BY h.joined_on DESC, k.candidate_code LIMIT 500`, params)).rows.map((r) => ({
      candidateId: r.id, candidateCode: r.candidate_code, candidateName: r.name, roleTitle: r.role_title, jobRequirementId: r.job_requirement_id, jobTitle: r.job_title,
      clientName: r.client_name, recruiterUserId: r.recruiter_user_id, joinedOn: r.joined_on, convertedEmployeeId: r.converted_employee_id,
    })));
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
      const earned = (await c.query<{ kind: string; total: string }>(
        `SELECT kind, sum(amount)::text AS total FROM recruiter_earnings WHERE tenant_id=$1 AND user_id=$2 AND status='active' AND earned_on BETWEEN $3::date AND $4::date GROUP BY kind`,
        [a.tenantId, userId, from, to])).rows;
      const byMonth = new Map(closures.map((r) => [r.month, r.n]));
      const targetByMonth = new Map(targets.map((r) => [r.month, r.n]));
      const total = closures.reduce((n, r) => n + r.n, 0);
      const target = targets.length ? targets.reduce((n, r) => n + r.n, 0) : null;
      const money = (k: string) => earned.find((r) => r.kind === k)?.total ?? '0.00';
      return {
        userId, period: q.period, from, to, closures: total, pendingClosures: pending.closures, pendingSelection: pending.selection,
        target, achievementPercent: target ? Math.round((total / target) * 100) : null,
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

  // ---- earnings -----------------------------------------------------------------------------------------------------
  async listEarnings(a: RequestAuth, q: { userId?: string }): Promise<EarningView[]> {
    const params: unknown[] = [a.tenantId]; const where = ['tenant_id=$1'];
    if (q.userId || (!hasPermission(a, 'recruiter.read_performance') && !hasPermission(a, 'recruiter.manage_performance'))) { params.push(this.subject(a, q.userId)); where.push(`user_id=$${params.length}`); }
    return this.db.run(ctxOf(a), async (c) => (await c.query(`${EARNING} WHERE ${where.join(' AND ')} ORDER BY earned_on DESC, created_at DESC LIMIT 500`, params)).rows.map(earningView));
  }
  async recordEarning(a: RequestAuth, body: unknown): Promise<EarningView> {
    const b = recordEarning.parse(body);
    return this.db.run(ctxOf(a, 'earning recorded'), async (c) => {
      await this.assertMember(c, a, b.userId);
      const r = (await c.query(
        `INSERT INTO recruiter_earnings (tenant_id, user_id, kind, amount, earned_on, title, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [a.tenantId, b.userId, b.kind, b.amount, b.earnedOn, b.title, b.note ?? null, a.userId])).rows[0]!;
      await this.audit.record(c, a, 'recruiter.earning_record', 'recruiter_earnings', r.id, null, { userId: b.userId, kind: b.kind, amount: b.amount, earnedOn: b.earnedOn });
      if (b.userId !== a.userId) {
        await notify(c, { tenantId: a.tenantId, userIds: [b.userId], eventKey: 'recruiter.earning_recorded', title: `New ${b.kind}: ${b.title}`, body: `₹${b.amount}`,
          data: { earningId: r.id }, dedupeKey: `earning:${r.id}` });
      }
      return earningView((await c.query(`${EARNING} WHERE tenant_id=$1 AND id=$2`, [a.tenantId, r.id])).rows[0]!);
    });
  }
  async voidEarning(a: RequestAuth, id: string, body: unknown): Promise<EarningView> {
    const b = voidEarning.parse(body);
    return this.db.run(ctxOf(a, b.reason), async (c) => {
      const cur = (await c.query<{ status: string }>('SELECT status FROM recruiter_earnings WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [a.tenantId, id])).rows[0];
      if (!cur) throw notFound('earning');
      if (cur.status === 'void') throw new ApiError('invalid_state', 409, 'This entry is already void');
      await c.query(`UPDATE recruiter_earnings SET status='void', void_reason=$3 WHERE tenant_id=$1 AND id=$2`, [a.tenantId, id, b.reason]);
      await this.audit.record(c, a, 'recruiter.earning_void', 'recruiter_earnings', id, { status: 'active' }, { status: 'void' }, b.reason);
      return earningView((await c.query(`${EARNING} WHERE tenant_id=$1 AND id=$2`, [a.tenantId, id])).rows[0]!);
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
        `SELECT t.id, t.title, t.notes, t.due_at, t.priority, t.completed_at, t.candidate_id, k.first_name FROM user_tasks t
           LEFT JOIN candidates k ON k.tenant_id=t.tenant_id AND k.id=t.candidate_id
          WHERE t.tenant_id=$1 AND t.owner_user_id=$2 AND ${done ? `t.completed_at > now() - interval '30 days'` : 't.completed_at IS NULL'}
          ORDER BY t.due_at NULLS LAST, t.created_at LIMIT 300`, [a.tenantId, a.userId])).rows) {
        items.push({ source: 'task', id: r.id, title: r.title, detail: r.notes ?? (r.first_name ? `About ${r.first_name}` : null), dueAt: iso(r.due_at), overdue: false, priority: r.priority,
          href: r.candidate_id ? `/recruitment/candidates/${r.candidate_id}` : null, done: !!r.completed_at, completable: true });
      }
      if (hasPermission(a, 'candidate.read')) {
        for (const r of (await c.query(
          `SELECT f.id, f.body, f.due_at, f.completed_at, k.id AS candidate_id, trim(k.first_name || ' ' || COALESCE(k.last_name,'')) AS name, k.phone_normalized AS phone
             FROM candidate_activities f JOIN candidates k ON k.tenant_id=f.tenant_id AND k.id=f.candidate_id
            WHERE f.tenant_id=$1 AND f.activity_type='follow_up' AND (k.recruiter_user_id=$2 OR f.created_by=$2) AND k.archived_at IS NULL
              AND ${done ? `f.completed_at > now() - interval '30 days'` : `f.completed_at IS NULL AND k.current_stage NOT IN ('joined','rejected','withdrawn')`}
            ORDER BY f.due_at LIMIT 300`, [a.tenantId, a.userId])).rows) {
          items.push({ source: 'follow_up', id: r.id, title: `Follow up with ${r.name}`, detail: [r.body, r.phone].filter(Boolean).join(' · '), dueAt: iso(r.due_at), overdue: false,
            priority: 'normal', href: `/recruitment/candidates/${r.candidate_id}`, done: !!r.completed_at, completable: true });
        }
        if (!done) {
          for (const r of (await c.query(`${INTERVIEW} WHERE i.tenant_id=$1 AND k.recruiter_user_id=$2 AND i.status='scheduled'
               AND i.scheduled_at > now() - interval '1 day' AND i.scheduled_at < now() + interval '7 days' ORDER BY i.scheduled_at LIMIT 100`, [a.tenantId, a.userId])).rows) {
            const v = interviewView(r);
            items.push({ source: 'interview', id: v.id, title: `${v.roundName}: ${v.candidateName}`, detail: [v.jobTitle, v.clientName, v.mode.replace('_', ' ')].filter(Boolean).join(' · '),
              dueAt: v.scheduledAt, overdue: false, priority: 'high', href: `/recruitment/candidates/${v.candidateId}`, done: false, completable: false });
          }
        }
      }
      for (const r of (await c.query(
        `SELECT t.id, t.title, to_char(t.due_date,'YYYY-MM-DD') AS due_date, t.status, t.phase, t.employee_id, trim(e.first_name || ' ' || COALESCE(e.last_name,'')) AS name FROM onboarding_tasks t
           JOIN employees e ON e.tenant_id=t.tenant_id AND e.id=t.employee_id
          WHERE t.tenant_id=$1 AND t.owner_user_id=$2 AND ${done ? `t.status IN ('done','waived') AND t.completed_at > now() - interval '30 days'` : `t.status IN ('pending','in_progress')`}
          ORDER BY t.due_date NULLS LAST LIMIT 200`, [a.tenantId, a.userId])).rows) {
        items.push({ source: 'checklist', id: r.id, title: r.title, detail: `${r.phase === 'offboarding' ? 'Exit' : 'Onboarding'} · ${r.name}`, dueAt: r.due_date ? `${r.due_date}T12:30:00.000Z` : null,   // end of the working day in India
          overdue: false, priority: 'normal', href: `/employees/${r.employee_id}?tab=onboarding`, done: ['done', 'waived'].includes(r.status), completable: false });
      }
      for (const i of items) i.overdue = !i.done && i.source !== 'interview' && !!i.dueAt && Date.parse(i.dueAt) < now;
      return items.sort((x, y) => (x.dueAt ?? '9999').localeCompare(y.dueAt ?? '9999'));
    });
  }
  async addTask(a: RequestAuth, body: unknown): Promise<MyTaskItem> {
    const b = createUserTask.parse(body);
    return this.db.run(ctxOf(a), async (c) => {
      if (b.candidateId && !(await c.query('SELECT 1 FROM candidates WHERE tenant_id=$1 AND id=$2', [a.tenantId, b.candidateId])).rows[0]) throw invalid('candidateId', 'unknown candidate');
      const open = (await c.query<{ n: number }>('SELECT count(*)::int n FROM user_tasks WHERE tenant_id=$1 AND owner_user_id=$2 AND completed_at IS NULL', [a.tenantId, a.userId])).rows[0]!.n;
      if (open >= 500) throw new ApiError('conflict', 409, 'You have 500 open tasks. Complete some before adding more.');
      const r = (await c.query(
        'INSERT INTO user_tasks (tenant_id, owner_user_id, title, notes, due_at, priority, candidate_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, title, notes, due_at, priority',
        [a.tenantId, a.userId, b.title, b.notes ?? null, b.dueAt ?? null, b.priority, b.candidateId ?? null])).rows[0]!;
      return { source: 'task', id: r.id, title: r.title, detail: r.notes, dueAt: iso(r.due_at), overdue: false, priority: r.priority, href: b.candidateId ? `/recruitment/candidates/${b.candidateId}` : null, done: false, completable: true };
    });
  }
  /** Your own tasks only: someone else's task reads as not found. */
  async setTaskDone(a: RequestAuth, id: string, done: boolean): Promise<void> {
    await this.db.run(ctxOf(a), async (c) => {
      const r = await c.query(`UPDATE user_tasks SET completed_at=${done ? 'COALESCE(completed_at, now())' : 'NULL'} WHERE tenant_id=$1 AND id=$2 AND owner_user_id=$3`, [a.tenantId, id, a.userId]);
      if (!r.rowCount) throw notFound('task');
    });
  }
  async removeTask(a: RequestAuth, id: string): Promise<void> {
    await this.db.run(ctxOf(a), async (c) => {
      const r = await c.query('DELETE FROM user_tasks WHERE tenant_id=$1 AND id=$2 AND owner_user_id=$3', [a.tenantId, id, a.userId]);
      if (!r.rowCount) throw notFound('task');
    });
  }
}
