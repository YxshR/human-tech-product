import { Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { hasPermission, inBranchScope } from '@convoy/authz';
import {
  ActivityView,
  CALLING_TABLE_DEFAULT,
  CANDIDATE_FIELDS,
  CandidateFieldView,
  FORM_ONLY_FIELDS,
  PIPELINE_TABLE_DEFAULT,
  CandidateSuggestions,
  CandidateView,
  ClientView,
  CustomValueType,
  JobView,
  StageHistoryView,
  addActivity,
  correctCallTime,
  placementEnded,
  candidateListQuery,
  changeStage,
  convertCandidate,
  createCandidate,
  createClient,
  createJob,
  decodeCursor,
  encodeCursor,
  setCallStatus,
  setCandidateCompensation,
  setCandidateField,
  updateCandidate,
  updateClient,
  updateJob,
  bulkAssignCandidates,
  candidateSummaryQuery,
  type CandidateBucket,
  type CandidateSummary,
} from '@convoy/contracts';
import { Database } from '../db';
import { RequestAuth } from '../auth/auth-context';
import { AuditService } from '../common/audit';
import { ApiError, forbidden, notFound } from '../common/errors';
import { tenantToday } from '../common/employee-access';
import { checkCustomValue } from '../platform/settings.service';
import { recordPolicyIncentive, recordRuleRewards } from './incentive-policy';
import { notify } from '../common/notify';
import { normalisePhone } from '../common/phone';

const ctxOf = (a: RequestAuth, reason?: string) => ({
  tenantId: a.tenantId,
  userId: a.userId,
  reason,
});
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
type Row = Record<string, unknown>;
const invalid = (path: string, message: string) =>
  new ApiError('validation_failed', 422, message, [{ path, message }]);
const like = (s: string) => `%${s.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

const CLIENT = `SELECT id, code, name, contact, status FROM clients`;
const clientView = (r: Row): ClientView => ({
  id: r.id as string,
  code: r.code as string,
  name: r.name as string,
  contact: r.contact as Record<string, unknown>,
  status: r.status as string,
});
const JOB = `SELECT j.id, j.code, j.title, j.client_id, j.location, j.openings, j.status, j.owner_user_id, to_char(j.opened_at,'YYYY-MM-DD') AS opened_at, to_char(j.closed_at,'YYYY-MM-DD') AS closed_at,
  j.description, j.skills, j.experience_min_months, j.experience_max_months, j.budget, j.qualification, j.salary_min::text AS salary_min, j.salary_max::text AS salary_max, j.salary_period,
  (SELECT count(*)::int FROM candidates k WHERE k.tenant_id=j.tenant_id AND k.job_requirement_id=j.id AND k.current_stage='joined') AS filled,
  (SELECT count(*)::int FROM candidates k WHERE k.tenant_id=j.tenant_id AND k.job_requirement_id=j.id AND k.archived_at IS NULL
      AND k.current_stage NOT IN ('joined','rejected','withdrawn')) AS active_candidates FROM job_requirements j`;
const jobView = (r: Row): JobView => ({
  id: r.id as string,
  code: r.code as string,
  title: r.title as string,
  clientId: (r.client_id as string | null) ?? null,
  location: (r.location as string | null) ?? null,
  openings: r.openings as number,
  filled: r.filled as number,
  status: r.status as string,
  ownerUserId: (r.owner_user_id as string | null) ?? null,
  openedAt: r.opened_at as string,
  closedAt: (r.closed_at as string | null) ?? null,
  description: (r.description as string | null) ?? null,
  skills: (r.skills as string[] | null) ?? [],
  experienceMinMonths: (r.experience_min_months as number | null) ?? null,
  experienceMaxMonths: (r.experience_max_months as number | null) ?? null,
  budget: (r.budget as string | null) ?? null,
  activeCandidates: (r.active_candidates as number) ?? 0,
  qualification: (r.qualification as string | null) ?? null,
  salaryMin: (r.salary_min as string | null) ?? null,
  salaryMax: (r.salary_max as string | null) ?? null,
  salaryPeriod: (r.salary_period as 'month' | 'year' | null) ?? null,
});
const CAND = `SELECT c.id, c.candidate_code, c.first_name, c.last_name, c.email_normalized, c.phone_normalized, c.city, c.source, c.client_id, c.job_requirement_id, c.role_title,
  c.recruiter_user_id, c.total_experience_months, c.relevant_experience_months, c.notice_period_days, to_char(c.available_from,'YYYY-MM-DD') AS available_from,
  c.current_stage, c.next_follow_up_at, c.closure_reason, c.tags, c.converted_employee_id, c.archived_at, c.version, c.call_status, c.last_called_at, c.updated_at, c.created_at, c.consent_at, to_char(c.left_on,'YYYY-MM-DD') AS left_on, c.left_reason, c.skills, c.qualification, c.languages,
  k.current_ctc::text AS current_ctc, k.expected_ctc::text AS expected_ctc,
  to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') AS updated_key
  FROM candidates c LEFT JOIN candidate_compensation k ON k.tenant_id=c.tenant_id AND k.candidate_id=c.id`;

/** The four groups of the candidates screen. Each is one condition on a candidate row `c`; no row matches two. */
const EARLY = `c.current_stage IN ('lead_new','contacted')`;
const BUCKET: Record<CandidateBucket, string> = {
  interested: `(${EARLY} AND c.call_status='interested')`,
  in_process: `c.current_stage IN ('screening','submitted_to_client','interview','on_hold')`,
  selected: `c.current_stage IN ('selected_offer','joined')`,
  closed: `(c.current_stage IN ('rejected','withdrawn') OR (${EARLY} AND c.call_status IN ('not_interested','wrong_number')))`,
};
/** The newest thing somebody wrote about the candidate: a note, or the note typed with a call (without the "Call: busy." in front). */
const REMARK = `(SELECT NULLIF(regexp_replace(x.body, '^Call: [a-z ]+(\\. |$)', ''), '') FROM candidate_activities x
  WHERE x.tenant_id=c.tenant_id AND x.candidate_id=c.id AND x.activity_type IN ('note','call') AND x.body !~ '^Call: [a-z ]+$' ORDER BY x.created_at DESC LIMIT 1)`;

@Injectable()
export class RecruitmentService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private candView(a: RequestAuth, r: Row): CandidateView {
    const v: CandidateView = {
      id: r.id as string,
      candidateCode: r.candidate_code as string,
      firstName: r.first_name as string,
      lastName: (r.last_name as string | null) ?? null,
      email: (r.email_normalized as string | null) ?? null,
      phone: (r.phone_normalized as string | null) ?? null,
      city: (r.city as string | null) ?? null,
      source: (r.source as string | null) ?? null,
      clientId: (r.client_id as string | null) ?? null,
      jobRequirementId: (r.job_requirement_id as string | null) ?? null,
      roleTitle: (r.role_title as string | null) ?? null,
      recruiterUserId: (r.recruiter_user_id as string | null) ?? null,
      totalExperienceMonths: (r.total_experience_months as number | null) ?? null,
      relevantExperienceMonths: (r.relevant_experience_months as number | null) ?? null,
      noticePeriodDays: (r.notice_period_days as number | null) ?? null,
      availableFrom: (r.available_from as string | null) ?? null,
      stage: r.current_stage as CandidateView['stage'],
      nextFollowUpAt: iso(r.next_follow_up_at as Date | null),
      closureReason: (r.closure_reason as string | null) ?? null,
      tags: r.tags as string[],
      convertedEmployeeId: (r.converted_employee_id as string | null) ?? null,
      archived: r.archived_at !== null,
      version: r.version as number,
      callStatus: r.call_status as CandidateView['callStatus'],
      lastCalledAt: iso(r.last_called_at as Date | null),
      updatedAt: (r.updated_at as Date).toISOString(),
      createdAt: (r.created_at as Date).toISOString(),
      consentAt: iso(r.consent_at as Date | null),
      leftOn: (r.left_on as string | null) ?? null,
      leftReason: (r.left_reason as string | null) ?? null,
      skills: (r.skills as string[] | null) ?? [],
      qualification: (r.qualification as string | null) ?? null,
      languages: (r.languages as string[] | null) ?? [],
    };
    // Who owns the candidate and when they were added are the company's to share: without the permission neither leaves the server.
    if (!hasPermission(a, 'candidate.read_recruiter')) v.recruiterUserId = null;
    if (!hasPermission(a, 'candidate.read_added_date')) delete v.createdAt;
    if (hasPermission(a, 'candidate.read_salary')) {
      v.currentCtc = (r.current_ctc as string | null) ?? null;
      v.expectedCtc = (r.expected_ctc as string | null) ?? null;
    }
    return v;
  }

  // ---- clients ------------------------------------------------------------------------------------------------------
  async listClients(a: RequestAuth): Promise<ClientView[]> {
    return this.db.run(ctxOf(a), async (c) =>
      (await c.query(`${CLIENT} WHERE tenant_id=$1 ORDER BY name`, [a.tenantId])).rows.map(
        clientView,
      ),
    );
  }
  async createClient(a: RequestAuth, body: unknown): Promise<ClientView> {
    const b = createClient.parse(body);
    return this.db.run(ctxOf(a), async (c) => {
      const r = (
        await c.query(
          `INSERT INTO clients (tenant_id, code, name, contact) VALUES ($1,$2,$3,$4) RETURNING id, code, name, contact, status`,
          [a.tenantId, b.code, b.name, JSON.stringify(b.contact ?? {})],
        )
      ).rows[0]!;
      await this.audit.record(c, a, 'client.create', 'clients', r.id, null, { code: b.code });
      return clientView(r);
    });
  }
  async updateClient(a: RequestAuth, id: string, body: unknown): Promise<ClientView> {
    const b = updateClient.parse(body);
    return this.db.run(ctxOf(a), async (c) => {
      const cur = (
        await c.query(`${CLIENT} WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [a.tenantId, id])
      ).rows[0];
      if (!cur) throw notFound('client');
      const r = (
        await c.query(
          `UPDATE clients SET name=COALESCE($3,name), contact=COALESCE($4,contact), status=COALESCE($5,status) WHERE tenant_id=$1 AND id=$2 RETURNING id, code, name, contact, status`,
          [
            a.tenantId,
            id,
            b.name ?? null,
            b.contact ? JSON.stringify(b.contact) : null,
            b.status ?? null,
          ],
        )
      ).rows[0]!;
      await this.audit.record(
        c,
        a,
        'client.update',
        'clients',
        id,
        { status: cur.status },
        { fields: Object.keys(b) },
      );
      return clientView(r);
    });
  }

  // ---- job requirements ---------------------------------------------------------------------------------------------
  async listJobs(a: RequestAuth, q: { status?: string; clientId?: string }): Promise<JobView[]> {
    const where = ['j.tenant_id=$1'];
    const params: unknown[] = [a.tenantId];
    if (q.status) {
      params.push(q.status);
      where.push(`j.status=$${params.length}`);
    }
    if (q.clientId) {
      params.push(q.clientId);
      where.push(`j.client_id=$${params.length}`);
    }
    return this.db.run(ctxOf(a), async (c) =>
      (
        await c.query(
          `${JOB} WHERE ${where.join(' AND ')} ORDER BY j.opened_at DESC, j.code`,
          params,
        )
      ).rows.map(jobView),
    );
  }
  async getJob(a: RequestAuth, id: string): Promise<JobView> {
    const r = await this.db.run(
      ctxOf(a),
      async (c) =>
        (await c.query(`${JOB} WHERE j.tenant_id=$1 AND j.id=$2`, [a.tenantId, id])).rows[0],
    );
    if (!r) throw notFound('job requirement');
    return jobView(r);
  }
  private async assertMember(
    c: PoolClient,
    a: RequestAuth,
    userId: string,
    path: string,
  ): Promise<void> {
    const ok = (
      await c.query(
        `SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'`,
        [a.tenantId, userId],
      )
    ).rows[0];
    if (!ok) throw invalid(path, 'that user is not an active member of this company');
  }
  async createJob(a: RequestAuth, body: unknown): Promise<JobView> {
    const b = createJob.parse(body);
    return this.db.run(ctxOf(a), async (c) => {
      if (
        b.clientId &&
        !(
          await c.query('SELECT 1 FROM clients WHERE tenant_id=$1 AND id=$2', [
            a.tenantId,
            b.clientId,
          ])
        ).rows[0]
      )
        throw invalid('clientId', 'unknown client');
      if (b.ownerUserId) await this.assertMember(c, a, b.ownerUserId, 'ownerUserId');
      if (b.salaryMin && b.salaryMax && Number(b.salaryMax) < Number(b.salaryMin))
        throw invalid('salaryMax', 'the highest salary cannot be below the lowest');
      const salaried = b.salaryMin !== undefined || b.salaryMax !== undefined;
      const id = (
        await c.query<{ id: string }>(
          `INSERT INTO job_requirements (tenant_id, client_id, code, title, location, openings, owner_user_id, opened_at, description, skills, experience_min_months, experience_max_months, budget, qualification,
           salary_min, salary_max, salary_period)
         VALUES ($1,$2,$3,$4,$5,$6,$7,(now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
          [
            a.tenantId,
            b.clientId ?? null,
            b.code,
            b.title,
            b.location ?? null,
            b.openings,
            b.ownerUserId ?? null,
            b.description ?? null,
            b.skills ?? [],
            b.experienceMinMonths ?? null,
            b.experienceMaxMonths ?? null,
            b.budget ?? null,
            b.qualification ?? null,
            b.salaryMin ?? null,
            b.salaryMax ?? null,
            salaried ? (b.salaryPeriod ?? 'year') : null,
          ],
        )
      ).rows[0]!.id;
      await this.audit.record(c, a, 'job.create', 'job_requirements', id, null, {
        code: b.code,
        openings: b.openings,
      });
      return jobView(
        (await c.query(`${JOB} WHERE j.tenant_id=$1 AND j.id=$2`, [a.tenantId, id])).rows[0]!,
      );
    });
  }
  async updateJob(a: RequestAuth, id: string, body: unknown): Promise<JobView> {
    const b = updateJob.parse(body);
    return this.db.run(ctxOf(a), async (c) => {
      const cur = (await c.query(`${JOB} WHERE j.tenant_id=$1 AND j.id=$2`, [a.tenantId, id]))
        .rows[0];
      if (!cur) throw notFound('job requirement');
      await c.query('SELECT 1 FROM job_requirements WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [
        a.tenantId,
        id,
      ]);
      if (b.ownerUserId) await this.assertMember(c, a, b.ownerUserId, 'ownerUserId');
      const openings = b.openings ?? (cur.openings as number);
      if (openings < (cur.filled as number))
        throw invalid(
          'openings',
          `${cur.filled} candidates have already joined, so openings cannot be lower`,
        );
      const status = b.status ?? (cur.status as string);
      if (status === 'filled' && (cur.filled as number) < openings)
        throw new ApiError(
          'invalid_state',
          409,
          'A requirement is only filled once every opening has a joined candidate',
        );
      const closing = ['filled', 'closed'].includes(status);
      const min =
        'experienceMinMonths' in b
          ? (b.experienceMinMonths ?? null)
          : (cur.experience_min_months as number | null);
      const max =
        'experienceMaxMonths' in b
          ? (b.experienceMaxMonths ?? null)
          : (cur.experience_max_months as number | null);
      if (min !== null && max !== null && max < min)
        throw invalid('experienceMaxMonths', 'maximum experience cannot be below the minimum');
      const payMin = 'salaryMin' in b ? (b.salaryMin ?? null) : (cur.salary_min as string | null);
      const payMax = 'salaryMax' in b ? (b.salaryMax ?? null) : (cur.salary_max as string | null);
      if (payMin !== null && payMax !== null && Number(payMax) < Number(payMin))
        throw invalid('salaryMax', 'the highest salary cannot be below the lowest');
      const payPeriod =
        payMin === null && payMax === null
          ? null
          : (b.salaryPeriod ?? (cur.salary_period as string | null) ?? 'year');
      await c.query(
        `UPDATE job_requirements SET title=COALESCE($3,title), location=CASE WHEN $4::boolean THEN $5 ELSE location END, openings=$6,
           owner_user_id=CASE WHEN $7::boolean THEN $8 ELSE owner_user_id END, status=$9,
           closed_at=CASE WHEN $10::boolean THEN COALESCE(closed_at, (now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date) ELSE NULL END,
           description=CASE WHEN $11::boolean THEN $12 ELSE description END, skills=COALESCE($13, skills),
           experience_min_months=$14, experience_max_months=$15, budget=CASE WHEN $16::boolean THEN $17 ELSE budget END,
           qualification=CASE WHEN $18::boolean THEN $19 ELSE qualification END, salary_min=$20, salary_max=$21, salary_period=$22
         WHERE tenant_id=$1 AND id=$2`,
        [
          a.tenantId,
          id,
          b.title ?? null,
          'location' in b,
          b.location ?? null,
          openings,
          'ownerUserId' in b,
          b.ownerUserId ?? null,
          status,
          closing,
          'description' in b,
          b.description ?? null,
          b.skills ?? null,
          min,
          max,
          'budget' in b,
          b.budget ?? null,
          'qualification' in b,
          b.qualification ?? null,
          payMin,
          payMax,
          payPeriod,
        ],
      );
      await this.audit.record(
        c,
        a,
        'job.update',
        'job_requirements',
        id,
        { status: cur.status, openings: cur.openings },
        { status, openings },
      );
      return jobView(
        (await c.query(`${JOB} WHERE j.tenant_id=$1 AND j.id=$2`, [a.tenantId, id])).rows[0]!,
      );
    });
  }

  // ---- candidates ---------------------------------------------------------------------------------------------------
  /** Looking at one recruiter's candidates reveals who owns which; only your own list is open to everyone. */
  private assertMayFilterByRecruiter(a: RequestAuth, recruiterUserId: string | undefined): void {
    if (
      recruiterUserId &&
      recruiterUserId !== a.userId &&
      !hasPermission(a, 'candidate.read_recruiter')
    )
      throw forbidden('You cannot filter candidates by recruiter');
  }

  private async assertRefs(
    c: PoolClient,
    a: RequestAuth,
    b: {
      clientId?: string | null;
      jobRequirementId?: string | null;
      recruiterUserId?: string | null;
    },
  ): Promise<void> {
    if (
      b.clientId &&
      !(
        await c.query('SELECT 1 FROM clients WHERE tenant_id=$1 AND id=$2', [
          a.tenantId,
          b.clientId,
        ])
      ).rows[0]
    )
      throw invalid('clientId', 'unknown client');
    if (
      b.jobRequirementId &&
      !(
        await c.query('SELECT 1 FROM job_requirements WHERE tenant_id=$1 AND id=$2', [
          a.tenantId,
          b.jobRequirementId,
        ])
      ).rows[0]
    )
      throw invalid('jobRequirementId', 'unknown job requirement');
    if (b.recruiterUserId) await this.assertMember(c, a, b.recruiterUserId, 'recruiterUserId');
  }
  private async assertNoDuplicate(
    c: PoolClient,
    a: RequestAuth,
    email: string | null,
    phone: string | null,
    exceptId?: string,
  ): Promise<void> {
    const d = (
      await c.query<{ candidate_code: string }>(
        `SELECT candidate_code FROM candidates WHERE tenant_id=$1 AND archived_at IS NULL AND ($4::uuid IS NULL OR id<>$4)
         AND (($2::text IS NOT NULL AND email_normalized=$2) OR ($3::text IS NOT NULL AND phone_normalized=$3)) LIMIT 1`,
        [a.tenantId, email, phone, exceptId ?? null],
      )
    ).rows[0];
    if (d)
      throw new ApiError(
        'conflict',
        409,
        `A candidate with the same email or phone already exists (${d.candidate_code})`,
      );
  }
  private async load(
    c: PoolClient,
    a: RequestAuth,
    id: string,
    lock = false,
    allowArchived = false,
  ): Promise<Row> {
    const r = (
      await c.query(`${CAND} WHERE c.tenant_id=$1 AND c.id=$2${lock ? ' FOR UPDATE OF c' : ''}`, [
        a.tenantId,
        id,
      ])
    ).rows[0];
    // A deleted (archived) candidate does not exist for anyone except the people who manage the archive.
    if (!r || (r.archived_at && !allowArchived && !hasPermission(a, 'candidate.purge')))
      throw notFound('candidate');
    return r;
  }

  async list(
    a: RequestAuth,
    query: unknown,
  ): Promise<{ data: CandidateView[]; nextCursor: string | null; total?: number }> {
    const q = candidateListQuery.parse(query);
    const params: unknown[] = [a.tenantId];
    const where = ['c.tenant_id=$1'];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (q.archived && !hasPermission(a, 'candidate.purge'))
      throw forbidden('Only the people who manage the archive can open it');
    where.push(q.archived ? 'c.archived_at IS NOT NULL' : 'c.archived_at IS NULL');
    if (q.stage) where.push(`c.current_stage=${add(q.stage)}`);
    if (q.bucket) where.push(BUCKET[q.bucket]);
    if (q.city) where.push(`lower(c.city)=lower(${add(q.city)})`);
    if (q.role) where.push(`lower(c.role_title)=lower(${add(q.role)})`);
    if (q.expMin !== undefined && q.expMax !== undefined && q.expMax < q.expMin)
      throw invalid('expMax', 'must not be below the lowest experience');
    if (q.expMin !== undefined) where.push(`c.total_experience_months >= ${add(q.expMin)}`);
    if (q.expMax !== undefined) where.push(`c.total_experience_months <= ${add(q.expMax)}`);
    if (q.clientId) where.push(`c.client_id=${add(q.clientId)}`);
    if (q.jobRequirementId) where.push(`c.job_requirement_id=${add(q.jobRequirementId)}`);
    this.assertMayFilterByRecruiter(a, q.recruiterUserId);
    if ((q.calledFrom || q.calledTo) && !hasPermission(a, 'candidate.read_added_date'))
      throw forbidden('You cannot filter candidates by date');
    if (q.recruiterUserId) where.push(`c.recruiter_user_id=${add(q.recruiterUserId)}`);
    if (q.followUpDue)
      where.push(
        `c.next_follow_up_at <= now() AND c.current_stage NOT IN ('joined','rejected','withdrawn')`,
      );
    if (q.mine) where.push(`c.recruiter_user_id=${add(a.userId)}`);
    // Days are the company's own: a call at 00:30 India time belongs to that Indian day.
    const day = (col: string) =>
      `(${col} AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date`;
    if (q.calledFrom && q.calledTo && q.calledTo < q.calledFrom)
      throw invalid('calledTo', 'must not be before the start date');
    if (q.calledFrom)
      where.push(
        `${day('COALESCE(c.last_called_at, c.created_at)')} >= ${add(q.calledFrom)}::date`,
      );
    if (q.calledTo)
      where.push(`${day('COALESCE(c.last_called_at, c.created_at)')} <= ${add(q.calledTo)}::date`);
    if (q.followUp === 'today')
      where.push(
        `${day('c.next_follow_up_at')} = ${day('now()')} AND c.current_stage NOT IN ('joined','rejected','withdrawn')`,
      );
    if (q.followUp === 'overdue')
      where.push(
        `c.next_follow_up_at < now() AND c.current_stage NOT IN ('joined','rejected','withdrawn')`,
      );
    if (q.callStatus) where.push(`c.call_status=${add(q.callStatus)}`);
    if (q.pipeline)
      where.push(
        `(c.call_status='interested' OR c.current_stage IN ('screening','submitted_to_client','interview','selected_offer','on_hold'))`,
      );
    if (q.q) {
      const p = add(like(q.q));
      // A number typed the way people write it ("98301 22334", "098301-22334", "+91 98301 22334") still finds the stored +91 form.
      const digits = /^[\d\s()+-]+$/.test(q.q) ? q.q.replace(/\D/g, '') : '';
      const phoneQ =
        digits.length >= 6
          ? ` OR c.phone_normalized LIKE ${add(`%${digits.length >= 10 ? digits.slice(-10) : digits}%`)}`
          : '';
      where.push(`(c.first_name ILIKE ${p} OR c.last_name ILIKE ${p} OR c.candidate_code ILIKE ${p} OR c.email_normalized ILIKE ${p} OR c.phone_normalized ILIKE ${p}${phoneQ} OR c.role_title ILIKE ${p}
        OR (c.first_name || ' ' || COALESCE(c.last_name,'')) ILIKE ${p} OR EXISTS (SELECT 1 FROM unnest(c.skills || c.languages) sk WHERE sk ILIKE ${p})
        OR EXISTS (SELECT 1 FROM custom_field_values sv JOIN custom_field_definitions sd ON sd.tenant_id=sv.tenant_id AND sd.id=sv.definition_id
                    WHERE sv.tenant_id=c.tenant_id AND sv.entity_id=c.id AND sd.entity_type='candidate' AND sd.searchable AND sd.active AND sd.visible_permission IS NULL
                      AND sv.value_json IS NOT NULL AND jsonb_typeof(sv.value_json) IN ('string','number','array') AND sv.value_json::text ILIKE ${p}))`);
    }
    // One answer of a field the company made filterable. A field it did not, or one behind a permission, matches nothing.
    if ((q.cfKey === undefined) !== (q.cfValue === undefined))
      throw invalid('cfValue', 'choose both the field and the answer');
    if (q.cfKey && q.cfValue) {
      const k = add(q.cfKey);
      const v = add(q.cfValue.toLowerCase());
      where.push(`EXISTS (SELECT 1 FROM custom_field_values fv JOIN custom_field_definitions fd ON fd.tenant_id=fv.tenant_id AND fd.id=fv.definition_id
                   WHERE fv.tenant_id=c.tenant_id AND fv.entity_id=c.id AND fd.entity_type='candidate' AND fd.internal_key=${k} AND fd.filterable AND fd.active AND fd.visible_permission IS NULL
                     AND CASE WHEN jsonb_typeof(fv.value_json)='array' THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(fv.value_json) x WHERE lower(x)=${v})
                              WHEN jsonb_typeof(fv.value_json)='boolean' THEN (fv.value_json #>> '{}') = ${v}
                              ELSE lower(fv.value_json #>> '{}')=${v} END)`);
    }
    if (q.page && q.cursor) throw invalid('page', 'use a page number or a cursor, not both');
    // Counted before the page is cut out, with every filter applied.
    const counted = q.page ? [...where] : null;
    const countParams = q.page ? [...params] : null;
    if (q.cursor) {
      let key: Array<string | number>;
      try {
        key = decodeCursor(q.cursor);
      } catch {
        throw invalid('cursor', 'invalid cursor');
      }
      if (
        typeof key[0] !== 'string' ||
        typeof key[1] !== 'string' ||
        !/^[0-9a-f-]{36}$/.test(key[1]) ||
        Number.isNaN(Date.parse(`${key[0]}Z`))
      )
        throw invalid('cursor', 'invalid cursor');
      where.push(
        `(c.updated_at AT TIME ZONE 'UTC', c.id) < (${add(key[0])}::timestamp, ${add(key[1])}::uuid)`,
      );
    }
    const limit = add(q.limit + 1);
    const offset = q.page ? ` OFFSET ${add((q.page - 1) * q.limit)}` : '';
    const total = counted
      ? await this.db.run(
          ctxOf(a),
          async (c) =>
            (
              await c.query<{ n: number }>(
                `SELECT count(*)::int AS n FROM candidates c WHERE ${counted.join(' AND ')}`,
                countParams!,
              )
            ).rows[0]!.n,
        )
      : undefined;
    const rows = await this.db.run(
      ctxOf(a),
      async (c) =>
        (
          await c.query(
            `${q.withRemark ? CAND.replace(' FROM candidates c', () => `, ${REMARK} AS remark FROM candidates c`) : CAND} WHERE ${where.join(' AND ')} ORDER BY c.updated_at DESC, c.id DESC LIMIT ${limit}${offset}`,
            params,
          )
        ).rows,
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    const data = page.map((r) =>
      q.withRemark
        ? { ...this.candView(a, r), remark: (r.remark as string | null) ?? null }
        : this.candView(a, r),
    );
    if (q.withCustom && data.length) {
      // Only fields the caller may see: a definition can require a permission to be visible.
      const vals = await this.db.run(
        ctxOf(a),
        async (c) =>
          (
            await c.query<{
              entity_id: string;
              internal_key: string;
              value_json: unknown;
              visible_permission: string | null;
            }>(
              `SELECT v.entity_id, d.internal_key, v.value_json, d.visible_permission FROM custom_field_values v
           JOIN custom_field_definitions d ON d.tenant_id=v.tenant_id AND d.id=v.definition_id
          WHERE v.tenant_id=$1 AND v.entity_type='candidate' AND v.entity_id = ANY($2::uuid[]) AND d.active`,
              [a.tenantId, data.map((d) => d.id)],
            )
          ).rows,
      );
      const byId = new Map(data.map((d) => [d.id, d]));
      for (const v of vals) {
        if (v.visible_permission && !hasPermission(a, v.visible_permission as never)) continue;
        const d = byId.get(v.entity_id);
        if (d) (d.custom ??= {})[v.internal_key] = v.value_json;
      }
    }
    return {
      data,
      nextCursor:
        !q.page && rows.length > q.limit && last
          ? encodeCursor([last.updated_key as string, last.id as string])
          : null,
      ...(total !== undefined ? { total } : {}),
    };
  }

  /** Several candidates handed to one recruiter. Archived ones and people who already became employees are left as they are. */
  async bulkAssign(a: RequestAuth, body: unknown): Promise<{ changed: number; skipped: number }> {
    const b = bulkAssignCandidates.parse(body);
    return this.db.run(ctxOf(a, 'candidates reassigned'), async (c) => {
      await this.assertMember(c, a, b.recruiterUserId, 'recruiterUserId');
      const rows = (
        await c.query<{ id: string; recruiter_user_id: string | null }>(
          `SELECT id, recruiter_user_id FROM candidates WHERE tenant_id=$1 AND id = ANY($2::uuid[]) AND archived_at IS NULL AND converted_employee_id IS NULL ORDER BY id FOR UPDATE`,
          [a.tenantId, b.ids],
        )
      ).rows;
      const move = rows.filter((r) => r.recruiter_user_id !== b.recruiterUserId);
      if (move.length)
        await c.query(
          'UPDATE candidates SET recruiter_user_id=$3 WHERE tenant_id=$1 AND id = ANY($2::uuid[])',
          [a.tenantId, move.map((r) => r.id), b.recruiterUserId],
        );
      for (const r of move)
        await this.audit.record(
          c,
          a,
          'candidate.update',
          'candidates',
          r.id,
          { recruiterUserId: r.recruiter_user_id },
          { recruiterUserId: b.recruiterUserId, bulk: true },
        );
      return { changed: move.length, skipped: b.ids.length - move.length };
    });
  }

  /** The counts on top of the candidates screen, for everyone's candidates or one recruiter's, and what can be filtered on. */
  async summary(a: RequestAuth, query: unknown): Promise<CandidateSummary> {
    const q = candidateSummaryQuery.parse(query);
    this.assertMayFilterByRecruiter(a, q.recruiterUserId);
    const who = q.mine ? a.userId : (q.recruiterUserId ?? null);
    return this.db.run(ctxOf(a), async (c) => {
      const scope = `c.tenant_id=$1 AND c.archived_at IS NULL AND ($2::uuid IS NULL OR c.recruiter_user_id=$2)`;
      const n = (
        await c.query<{
          total: number;
          this_month: number;
          interested: number;
          in_process: number;
          selected: number;
          closed: number;
        }>(
          `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE date_trunc('month', c.created_at AT TIME ZONE t.timezone) = date_trunc('month', now() AT TIME ZONE t.timezone))::int AS this_month,
                count(*) FILTER (WHERE ${BUCKET.interested})::int AS interested, count(*) FILTER (WHERE ${BUCKET.in_process})::int AS in_process,
                count(*) FILTER (WHERE ${BUCKET.selected})::int AS selected, count(*) FILTER (WHERE ${BUCKET.closed})::int AS closed
           FROM candidates c JOIN tenants t ON t.id=c.tenant_id WHERE ${scope}`,
          [a.tenantId, who],
        )
      ).rows[0]!;
      const top = async (col: string) =>
        (
          await c.query<{ v: string }>(
            `SELECT min(${col}) AS v FROM candidates c WHERE ${scope} AND ${col} IS NOT NULL AND btrim(${col}) <> '' GROUP BY lower(${col}) ORDER BY count(*) DESC, 1 LIMIT 60`,
            [a.tenantId, who],
          )
        ).rows
          .map((r) => r.v)
          .sort((x, y) => x.localeCompare(y));
      return {
        total: n.total,
        thisMonth: n.this_month,
        interested: n.interested,
        inProcess: n.in_process,
        selected: n.selected,
        closed: n.closed,
        cities: await top('c.city'),
        roles: await top('c.role_title'),
      };
    });
  }

  async get(a: RequestAuth, id: string): Promise<CandidateView> {
    return this.db.run(ctxOf(a), async (c) => this.candView(a, await this.load(c, a, id)));
  }

  async create(a: RequestAuth, body: unknown): Promise<CandidateView> {
    const b = createCandidate.parse(body);
    if (
      (b.currentCtc !== undefined || b.expectedCtc !== undefined) &&
      !hasPermission(a, 'candidate.read_salary')
    )
      throw forbidden('You cannot set candidate salary details');
    const email = b.email ?? null;
    const phone = b.phone ? normalisePhone(b.phone) : null;
    if (phone !== null && !/^\+?[0-9]{6,15}$/.test(phone))
      throw invalid('phone', 'expected a phone number');
    if (b.callStatus === 'call_back' && !b.nextFollowUpAt)
      throw invalid('nextFollowUpAt', 'a call-back needs a follow-up time');
    return this.db.run(ctxOf(a, 'candidate created'), async (c) => {
      await this.assertRefs(c, a, b);
      await this.assertRequired(c, a, b as Record<string, unknown>);
      const custom = await this.checkCustom(c, a, b.custom ?? {});
      await this.assertNoDuplicate(c, a, email, phone);
      const called = b.callStatus !== undefined && b.callStatus !== 'not_called';
      const code = (
        await c.query<{ n: string }>(`SELECT app.next_number('candidate','CAN-',5::smallint) AS n`)
      ).rows[0]!.n;
      const id = (
        await c.query<{ id: string }>(
          `INSERT INTO candidates (tenant_id, candidate_code, first_name, last_name, email_normalized, phone_normalized, city, source, client_id, job_requirement_id, role_title,
           recruiter_user_id, total_experience_months, relevant_experience_months, notice_period_days, available_from, next_follow_up_at, tags, created_by,
           skills, qualification, call_status, last_called_at, last_called_by, languages)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22, CASE WHEN $23::boolean THEN now() END, CASE WHEN $23::boolean THEN $19::uuid END, $24) RETURNING id`,
          [
            a.tenantId,
            code,
            b.firstName,
            b.lastName ?? null,
            email,
            phone,
            b.city ?? null,
            b.source ?? null,
            b.clientId ?? null,
            b.jobRequirementId ?? null,
            b.roleTitle ?? null,
            b.recruiterUserId ?? a.userId,
            b.totalExperienceMonths ?? null,
            b.relevantExperienceMonths ?? null,
            b.noticePeriodDays ?? null,
            b.availableFrom ?? null,
            b.nextFollowUpAt ?? null,
            b.tags ?? [],
            a.userId,
            b.skills ?? [],
            b.qualification ?? null,
            called ? b.callStatus : 'not_called',
            called,
            b.languages ?? [],
          ],
        )
      ).rows[0]!.id;
      if (b.consentGiven)
        await c.query(
          'UPDATE candidates SET consent_at=now(), consent_by=$3 WHERE tenant_id=$1 AND id=$2',
          [a.tenantId, id, a.userId],
        );
      // The first call, its note and the follow-up go on the timeline, exactly as if they had been logged on the candidate's page.
      if (called) {
        const label = b.callStatus!.replace(/_/g, ' ');
        await c.query(
          `INSERT INTO candidate_activities (tenant_id, candidate_id, activity_type, body, call_status, created_by) VALUES ($1,$2,'call',$3,$4,$5)`,
          [
            a.tenantId,
            id,
            b.note ? `Call: ${label}. ${b.note}` : `Call: ${label}`,
            b.callStatus,
            a.userId,
          ],
        );
      } else if (b.note) {
        await c.query(
          `INSERT INTO candidate_activities (tenant_id, candidate_id, activity_type, body, created_by) VALUES ($1,$2,'note',$3,$4)`,
          [a.tenantId, id, b.note, a.userId],
        );
      }
      if (b.nextFollowUpAt) {
        await c.query(
          `INSERT INTO candidate_activities (tenant_id, candidate_id, activity_type, body, due_at, created_by) VALUES ($1,$2,'follow_up',$3,$4,$5)`,
          [
            a.tenantId,
            id,
            b.callStatus === 'call_back' ? 'Call back' : 'Follow up',
            b.nextFollowUpAt,
            a.userId,
          ],
        );
      }
      for (const { definitionId, value } of custom) {
        await c.query(
          `INSERT INTO custom_field_values (tenant_id, definition_id, entity_type, entity_id, value_json, updated_by) VALUES ($1,$2,'candidate',$3,$4,$5)`,
          [a.tenantId, definitionId, id, JSON.stringify(value), a.userId],
        );
      }
      if (b.currentCtc !== undefined || b.expectedCtc !== undefined) {
        await c.query(
          `INSERT INTO candidate_compensation (tenant_id, candidate_id, current_ctc, expected_ctc, updated_by) VALUES ($1,$2,$3,$4,$5)`,
          [a.tenantId, id, b.currentCtc ?? null, b.expectedCtc ?? null, a.userId],
        );
      }
      await this.audit.record(c, a, 'candidate.create', 'candidates', id, null, {
        candidateCode: code,
      });
      return this.candView(a, await this.load(c, a, id));
    });
  }

  // ---- the calling sheet's fields ------------------------------------------------------------------------------------
  /**
   * Every field of the calling sheet as the company has shaped it: built-in fields first in their own order, then the
   * company's custom fields, unless a position says otherwise. Retired custom fields are left out; their values stay.
   */
  async fields(a: RequestAuth): Promise<CandidateFieldView[]> {
    return this.db.run(ctxOf(a), (c) => this.loadFields(c, a));
  }
  private async loadFields(c: PoolClient, a: RequestAuth): Promise<CandidateFieldView[]> {
    const settings = new Map(
      (
        await c.query<{
          field_key: string;
          label: string | null;
          visible: boolean;
          required: boolean;
          position: number | null;
          in_table: boolean | null;
          in_pipeline: boolean | null;
        }>(
          'SELECT field_key, label, visible, required, position, in_table, in_pipeline FROM candidate_field_settings WHERE tenant_id=$1',
          [a.tenantId],
        )
      ).rows.map((r) => [r.field_key, r]),
    );
    // A hidden field is in no table; a field with no column (a note) never is.
    const cols = (
      key: string,
      visible: boolean,
      st: { in_table: boolean | null; in_pipeline: boolean | null } | undefined,
    ) => {
      const column = !FORM_ONLY_FIELDS.includes(key);
      return {
        column,
        inTable: column && visible && (st?.in_table ?? CALLING_TABLE_DEFAULT.includes(key)),
        inPipeline: column && visible && (st?.in_pipeline ?? PIPELINE_TABLE_DEFAULT.includes(key)),
      };
    };
    const defs = (
      await c.query<{
        internal_key: string;
        label: string;
        value_type: string;
        required: boolean;
        options: string[];
        visible_permission: string | null;
      }>(
        `SELECT internal_key, label, value_type, required, options, visible_permission FROM custom_field_definitions WHERE tenant_id=$1 AND entity_type='candidate' AND active ORDER BY created_at, internal_key`,
        [a.tenantId],
      )
    ).rows.filter((d) => !d.visible_permission || hasPermission(a, d.visible_permission as never));
    const out: CandidateFieldView[] = [];
    CANDIDATE_FIELDS.forEach((f, i) => {
      const st = settings.get(f.key);
      const locked = 'locked' in f && f.locked === true;
      out.push({
        key: f.key,
        label: st?.label ?? f.label,
        defaultLabel: f.label,
        custom: false,
        valueType: null,
        options: [],
        visible: locked ? true : (st?.visible ?? true),
        required: locked ? true : (st?.required ?? false),
        position: st?.position ?? (i + 1) * 10,
        locked,
        ...cols(f.key, locked ? true : (st?.visible ?? true), st),
      });
    });
    defs.forEach((d, i) => {
      const st = settings.get(`cf:${d.internal_key}`);
      out.push({
        key: `cf:${d.internal_key}`,
        label: d.label,
        defaultLabel: d.label,
        custom: true,
        valueType: d.value_type,
        options: d.options ?? [],
        visible: st?.visible ?? true,
        required: d.required,
        position: st?.position ?? 500 + i * 10,
        locked: false,
        ...cols(`cf:${d.internal_key}`, st?.visible ?? true, st),
      });
    });
    return out.sort((x, y) => x.position - y.position || x.key.localeCompare(y.key));
  }
  /** A company administrator renames, hides, reorders or requires a field. The key (and every stored value) stays as it is. */
  async setField(a: RequestAuth, key: string, body: unknown): Promise<CandidateFieldView[]> {
    const b = setCandidateField.parse(body);
    return this.db.run(ctxOf(a, 'calling sheet field changed'), async (c) => {
      const builtIn = CANDIDATE_FIELDS.find((f) => f.key === key);
      if (!builtIn) {
        const cf = /^cf:([a-z][a-z0-9_]{1,40})$/.exec(key);
        if (
          !cf ||
          !(
            await c.query(
              `SELECT 1 FROM custom_field_definitions WHERE tenant_id=$1 AND entity_type='candidate' AND internal_key=$2`,
              [a.tenantId, cf[1]],
            )
          ).rows[0]
        )
          throw notFound('field');
        if (b.label !== undefined || b.required !== undefined)
          throw invalid(
            'label',
            'rename a custom field, or make it required, under Settings → Custom fields',
          );
      } else if (
        'locked' in builtIn &&
        builtIn.locked &&
        (b.visible === false || b.required === false)
      ) {
        throw invalid('visible', `${builtIn.label} is always shown and required`);
      }
      // Nobody could add a candidate if both ways to reach them were hidden.
      if (b.visible === false && (key === 'phone' || key === 'email')) {
        const other = key === 'phone' ? 'email' : 'phone';
        if (
          (
            await c.query(
              'SELECT 1 FROM candidate_field_settings WHERE tenant_id=$1 AND field_key=$2 AND NOT visible',
              [a.tenantId, other],
            )
          ).rows[0]
        )
          throw invalid('visible', 'keep at least one of phone and email');
      }
      if (b.required && b.visible === false)
        throw invalid('required', 'a hidden field cannot be required');
      if ((b.inTable || b.inPipeline) && FORM_ONLY_FIELDS.includes(key))
        throw invalid(
          b.inTable ? 'inTable' : 'inPipeline',
          'this field is part of the entry form only: the name is always the first column, and notes are kept on the candidate’s timeline',
        );
      const before =
        (
          await c.query(
            'SELECT label, visible, required, position, in_table, in_pipeline FROM candidate_field_settings WHERE tenant_id=$1 AND field_key=$2 FOR UPDATE',
            [a.tenantId, key],
          )
        ).rows[0] ?? null;
      await c.query(
        `INSERT INTO candidate_field_settings (tenant_id, field_key, label, visible, required, position, updated_by, in_table, in_pipeline) VALUES ($1,$2,$3,COALESCE($5,true),COALESCE($7,false),$9,$10,$12,$14)
         ON CONFLICT (tenant_id, field_key) DO UPDATE SET
           in_table=CASE WHEN $13::boolean THEN EXCLUDED.in_table ELSE candidate_field_settings.in_table END,
           in_pipeline=CASE WHEN $15::boolean THEN EXCLUDED.in_pipeline ELSE candidate_field_settings.in_pipeline END,
           label=CASE WHEN $4::boolean THEN EXCLUDED.label ELSE candidate_field_settings.label END,
           visible=CASE WHEN $6::boolean THEN EXCLUDED.visible ELSE candidate_field_settings.visible END,
           required=CASE WHEN $8::boolean THEN EXCLUDED.required WHEN $6::boolean AND NOT EXCLUDED.visible THEN false ELSE candidate_field_settings.required END,
           position=CASE WHEN $11::boolean THEN EXCLUDED.position ELSE candidate_field_settings.position END, updated_by=EXCLUDED.updated_by`,
        [
          a.tenantId,
          key,
          b.label ?? null,
          'label' in b,
          b.visible ?? null,
          'visible' in b,
          b.required ?? null,
          'required' in b,
          b.position ?? null,
          a.userId,
          'position' in b,
          b.inTable ?? null,
          'inTable' in b,
          b.inPipeline ?? null,
          'inPipeline' in b,
        ],
      );
      await this.audit.record(
        c,
        a,
        'candidate_field.update',
        'candidate_field_settings',
        null,
        before
          ? {
              key,
              label: before.label,
              visible: before.visible,
              required: before.required,
              position: before.position,
              inTable: before.in_table,
              inPipeline: before.in_pipeline,
            }
          : { key, builtInDefault: true },
        { key, ...b },
      );
      return this.loadFields(c, a);
    });
  }
  /** Fields the company has marked required must be filled when a candidate is added by hand. */
  private async assertRequired(
    c: PoolClient,
    a: RequestAuth,
    b: Record<string, unknown>,
  ): Promise<void> {
    const required = (
      await c.query<{ field_key: string; label: string | null }>(
        'SELECT field_key, label FROM candidate_field_settings WHERE tenant_id=$1 AND required AND visible',
        [a.tenantId],
      )
    ).rows;
    for (const r of required) {
      const f = CANDIDATE_FIELDS.find((x) => x.key === r.field_key);
      if (!f) continue;
      const v = b[f.key];
      // Salary can only be asked of people allowed to enter it.
      if (
        (f.key === 'currentCtc' || f.key === 'expectedCtc') &&
        !hasPermission(a, 'candidate.read_salary')
      )
        continue;
      if (
        v === undefined ||
        v === null ||
        v === '' ||
        (Array.isArray(v) && v.length === 0) ||
        (f.key === 'callStatus' && v === 'not_called')
      )
        throw invalid(f.key, `${r.label ?? f.label} is required`);
    }
  }
  /** Custom values sent with a new candidate, checked against the company's definitions. Empty answers are left out. */
  private async checkCustom(
    c: PoolClient,
    a: RequestAuth,
    values: Record<string, unknown>,
  ): Promise<Array<{ definitionId: string; value: unknown }>> {
    const defs = (
      await c.query<{
        id: string;
        internal_key: string;
        label: string;
        value_type: CustomValueType;
        options: string[];
        required: boolean;
        active: boolean;
        editable_permission: string | null;
      }>(
        `SELECT id, internal_key, label, value_type, options, required, active, editable_permission FROM custom_field_definitions WHERE tenant_id=$1 AND entity_type='candidate'`,
        [a.tenantId],
      )
    ).rows;
    const hidden = new Set(
      (
        await c.query<{ field_key: string }>(
          `SELECT field_key FROM candidate_field_settings WHERE tenant_id=$1 AND NOT visible`,
          [a.tenantId],
        )
      ).rows.map((r) => r.field_key),
    );
    const byKey = new Map(defs.map((d) => [d.internal_key, d]));
    const out: Array<{ definitionId: string; value: unknown }> = [];
    for (const [k, raw] of Object.entries(values)) {
      const d = byKey.get(k);
      if (!d) throw invalid(`custom.${k}`, `unknown field "${k}"`);
      if (!d.active) throw invalid(`custom.${k}`, `${d.label} is no longer in use`);
      if (d.editable_permission && !hasPermission(a, d.editable_permission as never))
        throw forbidden(`You cannot fill in ${d.label}`);
      if (raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)) continue;
      // A browser form sends a single choice of a multi-select as text.
      out.push({
        definitionId: d.id,
        value: checkCustomValue(
          d,
          d.value_type === 'multi_select' && typeof raw === 'string' ? [raw] : raw,
        ),
      });
    }
    const given = new Set(out.map((o) => o.definitionId));
    for (const d of defs) {
      if (
        d.active &&
        d.required &&
        !hidden.has(`cf:${d.internal_key}`) &&
        !given.has(d.id) &&
        (!d.editable_permission || hasPermission(a, d.editable_permission as never))
      )
        throw invalid(`custom.${d.internal_key}`, `${d.label} is required`);
    }
    return out;
  }

  /** The clients and job descriptions this recruiter used most recently, so the entry form can offer them first. */
  async suggestions(a: RequestAuth): Promise<CandidateSuggestions> {
    return this.db.run(ctxOf(a), async (c) => {
      const clients = (
        await c.query<{ id: string; name: string; uses: number }>(
          `SELECT cl.id, cl.name, x.uses FROM (
           SELECT COALESCE(k.client_id, j.client_id) AS client_id, count(*)::int AS uses, max(k.created_at) AS last_used
             FROM candidates k LEFT JOIN job_requirements j ON j.tenant_id=k.tenant_id AND j.id=k.job_requirement_id
            WHERE k.tenant_id=$1 AND k.created_by=$2 AND k.created_at > now() - interval '60 days' AND COALESCE(k.client_id, j.client_id) IS NOT NULL
            GROUP BY 1) x JOIN clients cl ON cl.tenant_id=$1 AND cl.id=x.client_id AND cl.status='active'
          ORDER BY x.last_used DESC LIMIT 5`,
          [a.tenantId, a.userId],
        )
      ).rows;
      const jobs = (
        await c.query<{
          id: string;
          title: string;
          code: string;
          client_id: string | null;
          uses: number;
        }>(
          `SELECT j.id, j.title, j.code, j.client_id, x.uses FROM (
           SELECT job_requirement_id, count(*)::int AS uses, max(created_at) AS last_used FROM candidates
            WHERE tenant_id=$1 AND created_by=$2 AND created_at > now() - interval '60 days' AND job_requirement_id IS NOT NULL GROUP BY 1) x
           JOIN job_requirements j ON j.tenant_id=$1 AND j.id=x.job_requirement_id AND j.status='open'
          ORDER BY x.last_used DESC LIMIT 5`,
          [a.tenantId, a.userId],
        )
      ).rows;
      return {
        clients,
        jobs: jobs.map((j) => ({
          id: j.id,
          title: j.title,
          code: j.code,
          clientId: j.client_id,
          uses: j.uses,
        })),
      };
    });
  }

  async update(a: RequestAuth, id: string, body: unknown): Promise<CandidateView> {
    const { version, ...b } = updateCandidate.parse(body);
    return this.db.run(ctxOf(a, 'candidate updated'), async (c) => {
      const cur = await this.load(c, a, id, true);
      if (cur.archived_at)
        throw new ApiError('invalid_state', 409, 'An archived candidate cannot be edited');
      if (cur.converted_employee_id)
        throw new ApiError(
          'invalid_state',
          409,
          'This candidate has joined and is now an employee',
        );
      if (cur.version !== version)
        throw new ApiError(
          'version_conflict',
          409,
          'This record was changed by someone else; reload and try again',
        );
      await this.assertRefs(c, a, b);
      // A field the company requires cannot be emptied by an edit either.
      for (const r of (
        await c.query<{ field_key: string; label: string | null }>(
          'SELECT field_key, label FROM candidate_field_settings WHERE tenant_id=$1 AND required AND visible',
          [a.tenantId],
        )
      ).rows) {
        const f = CANDIDATE_FIELDS.find((x) => x.key === r.field_key);
        if (!f || !(f.key in b)) continue;
        const v = (b as Record<string, unknown>)[f.key];
        if (v === null || v === '' || (Array.isArray(v) && v.length === 0))
          throw invalid(f.key, `${r.label ?? f.label} is required`);
      }
      const email = 'email' in b ? (b.email ?? null) : (cur.email_normalized as string | null);
      const phone =
        'phone' in b
          ? b.phone
            ? normalisePhone(b.phone)
            : null
          : (cur.phone_normalized as string | null);
      if (phone !== null && !/^\+?[0-9]{6,15}$/.test(phone))
        throw invalid('phone', 'expected a phone number');
      if (email === null && phone === null)
        throw invalid('email', 'an email or a phone number is required');
      const total = b.totalExperienceMonths ?? (cur.total_experience_months as number | null);
      const relevant =
        b.relevantExperienceMonths ?? (cur.relevant_experience_months as number | null);
      if (total !== null && relevant !== null && relevant > total)
        throw invalid(
          'relevantExperienceMonths',
          'relevant experience cannot exceed total experience',
        );
      if (email !== cur.email_normalized || phone !== cur.phone_normalized)
        await this.assertNoDuplicate(c, a, email, phone, id);
      const COL: Record<string, string> = {
        firstName: 'first_name',
        lastName: 'last_name',
        city: 'city',
        source: 'source',
        clientId: 'client_id',
        jobRequirementId: 'job_requirement_id',
        roleTitle: 'role_title',
        recruiterUserId: 'recruiter_user_id',
        totalExperienceMonths: 'total_experience_months',
        relevantExperienceMonths: 'relevant_experience_months',
        noticePeriodDays: 'notice_period_days',
        availableFrom: 'available_from',
        nextFollowUpAt: 'next_follow_up_at',
        tags: 'tags',
        skills: 'skills',
        qualification: 'qualification',
        languages: 'languages',
      };
      const sets: string[] = ['email_normalized=$3', 'phone_normalized=$4'];
      const params: unknown[] = [a.tenantId, id, email, phone];
      for (const [k, v] of Object.entries(b)) {
        if (k === 'email' || k === 'phone') continue;
        params.push(v ?? null);
        sets.push(`${COL[k]}=$${params.length}`);
      }
      await c.query(
        `UPDATE candidates SET ${sets.join(', ')} WHERE tenant_id=$1 AND id=$2`,
        params,
      );
      await this.audit.record(c, a, 'candidate.update', 'candidates', id, null, {
        fields: Object.keys(b),
      }); // field names only: contact details stay out of the log
      return this.candView(a, await this.load(c, a, id));
    });
  }

  async setCompensation(a: RequestAuth, id: string, body: unknown): Promise<CandidateView> {
    const b = setCandidateCompensation.parse(body);
    // Seeing salary is not the same as setting it: that also takes the right to edit candidates.
    if (!hasPermission(a, 'candidate.update'))
      throw forbidden('You can see candidate salary details but not change them');
    return this.db.run(ctxOf(a), async (c) => {
      const cur = await this.load(c, a, id, true);
      if (cur.archived_at || cur.converted_employee_id)
        throw new ApiError('invalid_state', 409, 'This candidate can no longer be edited');
      await c.query(
        `INSERT INTO candidate_compensation (tenant_id, candidate_id, current_ctc, expected_ctc, updated_by) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (tenant_id, candidate_id) DO UPDATE SET current_ctc=EXCLUDED.current_ctc, expected_ctc=EXCLUDED.expected_ctc, updated_by=EXCLUDED.updated_by`,
        [a.tenantId, id, b.currentCtc, b.expectedCtc, a.userId],
      );
      await this.audit.record(c, a, 'candidate.salary_update', 'candidates', id, null, {
        fields: ['currentCtc', 'expectedCtc'],
      });
      return this.candView(a, await this.load(c, a, id));
    });
  }

  async archive(a: RequestAuth, id: string, restore: boolean): Promise<CandidateView> {
    return this.db.run(ctxOf(a), async (c) => {
      const cur = await this.load(c, a, id, true);
      if (cur.converted_employee_id)
        throw new ApiError(
          'invalid_state',
          409,
          'This candidate has joined and is now an employee',
        );
      if (restore)
        await this.assertNoDuplicate(
          c,
          a,
          cur.email_normalized as string | null,
          cur.phone_normalized as string | null,
          id,
        );
      await c.query(
        `UPDATE candidates SET archived_at=${restore ? 'NULL' : 'COALESCE(archived_at, now())'} WHERE tenant_id=$1 AND id=$2`,
        [a.tenantId, id],
      );
      await this.audit.record(
        c,
        a,
        restore ? 'candidate.restore' : 'candidate.archive',
        'candidates',
        id,
        null,
        null,
      );
      return this.candView(a, await this.load(c, a, id, false, true));
    });
  }

  /** Why this archived candidate cannot be erased, or null when it can. */
  private async eraseBlocker(c: PoolClient, a: RequestAuth, id: string): Promise<string | null> {
    const r = (
      await c.query<{ converted: boolean; earnings: boolean; privacy: boolean }>(
        `SELECT c.converted_employee_id IS NOT NULL AS converted,
              EXISTS (SELECT 1 FROM recruiter_earnings e WHERE e.tenant_id=c.tenant_id AND e.candidate_id=c.id) AS earnings,
              EXISTS (SELECT 1 FROM privacy_requests p WHERE p.tenant_id=c.tenant_id AND p.subject_candidate_id=c.id) AS privacy
         FROM candidates c WHERE c.tenant_id=$1 AND c.id=$2 AND c.archived_at IS NOT NULL`,
        [a.tenantId, id],
      )
    ).rows[0];
    if (!r) return 'not in the archive';
    if (r.converted) return 'joined as an employee';
    if (r.earnings) return 'has recruiter earnings on record';
    if (r.privacy) return 'has a privacy request on record';
    return null;
  }

  /** Removes one archived candidate and everything attached to it. Call it inside a transaction. */
  private async eraseOne(c: PoolClient, a: RequestAuth, id: string): Promise<void> {
    const code = (
      await c.query<{ candidate_code: string }>(
        'SELECT candidate_code FROM candidates WHERE tenant_id=$1 AND id=$2',
        [a.tenantId, id],
      )
    ).rows[0]!.candidate_code;
    const files = (
      await c.query<{ file_id: string }>(
        'DELETE FROM candidate_documents WHERE tenant_id=$1 AND candidate_id=$2 RETURNING file_id',
        [a.tenantId, id],
      )
    ).rows;
    if (files.length)
      await c.query(
        `UPDATE stored_files SET status='deleted' WHERE tenant_id=$1 AND id = ANY($2::uuid[])`,
        [a.tenantId, files.map((f) => f.file_id)],
      );
    await c.query('DELETE FROM candidate_activities WHERE tenant_id=$1 AND candidate_id=$2', [
      a.tenantId,
      id,
    ]);
    await c.query('DELETE FROM candidate_interviews WHERE tenant_id=$1 AND candidate_id=$2', [
      a.tenantId,
      id,
    ]);
    await c.query('DELETE FROM user_tasks WHERE tenant_id=$1 AND candidate_id=$2', [
      a.tenantId,
      id,
    ]);
    await c.query('DELETE FROM candidate_compensation WHERE tenant_id=$1 AND candidate_id=$2', [
      a.tenantId,
      id,
    ]);
    await c.query(
      `DELETE FROM custom_field_values WHERE tenant_id=$1 AND entity_type='candidate' AND entity_id=$2`,
      [a.tenantId, id],
    );
    await c.query('SELECT app.erase_candidate_history($1,$2)', [a.tenantId, id]);
    await c.query('DELETE FROM candidates WHERE tenant_id=$1 AND id=$2', [a.tenantId, id]);
    // The audit trail keeps only the candidate's code, never their details.
    await this.audit.record(c, a, 'candidate.erase', 'candidates', id, { code }, null);
  }

  /** Admin only: delete one archived candidate for good. */
  async erase(a: RequestAuth, id: string): Promise<{ erased: number }> {
    return this.db.run(ctxOf(a, 'candidate erased'), async (c) => {
      await this.load(c, a, id, true, true);
      const why = await this.eraseBlocker(c, a, id);
      if (why) throw new ApiError('invalid_state', 409, `This candidate cannot be erased: ${why}`);
      await this.eraseOne(c, a, id);
      return { erased: 1 };
    });
  }

  /** Admin only: delete everything in the archive that may be deleted; the rest stays archived and is counted. */
  async eraseArchive(a: RequestAuth, body: unknown): Promise<{ erased: number; kept: number }> {
    if ((body as { confirm?: unknown } | null)?.confirm !== true)
      throw invalid('confirm', 'confirm that you want to delete the whole archive');
    return this.db.run(ctxOf(a, 'archive erased'), async (c) => {
      const ids = (
        await c.query<{ id: string }>(
          'SELECT id FROM candidates WHERE tenant_id=$1 AND archived_at IS NOT NULL ORDER BY id LIMIT 500 FOR UPDATE',
          [a.tenantId],
        )
      ).rows.map((r) => r.id);
      let erased = 0;
      let kept = 0;
      for (const id of ids) {
        if (await this.eraseBlocker(c, a, id)) {
          kept++;
          continue;
        }
        await this.eraseOne(c, a, id);
        erased++;
      }
      return { erased, kept };
    });
  }

  async changeStage(a: RequestAuth, id: string, body: unknown): Promise<CandidateView> {
    const b = changeStage.parse(body);
    return this.db.run(ctxOf(a, b.reason), async (c) => {
      const cur = await this.load(c, a, id, true);
      // Placed with a client: the candidate joins the client, not this company, so no employee record is made.
      // Someone hired into this company joins by being converted to an employee instead.
      if (b.stage === 'joined' && !cur.client_id)
        throw new ApiError(
          'invalid_state',
          409,
          'A candidate hired into this company joins by being converted to an employee. Only a candidate placed with a client is marked as joined here.',
        );
      if (cur.archived_at)
        throw new ApiError('invalid_state', 409, 'An archived candidate cannot change stage');
      const from = cur.current_stage as string;
      if (from === b.stage)
        throw new ApiError('invalid_state', 409, `The candidate is already in ${from}`);
      const needs = (
        await c.query<{ n: boolean }>('SELECT app.candidate_stage_needs_reason($1,$2) AS n', [
          from,
          b.stage,
        ])
      ).rows[0]!.n;
      if (needs && !b.reason)
        throw invalid('reason', `A reason is required to move from ${from} to ${b.stage}`);
      const closing = b.stage === 'rejected' || b.stage === 'withdrawn';
      await c.query(
        `UPDATE candidates SET current_stage=$3, closure_reason=$4,
           next_follow_up_at=CASE WHEN $5::boolean THEN NULL ELSE next_follow_up_at END WHERE tenant_id=$1 AND id=$2`,
        [a.tenantId, id, b.stage, closing ? b.reason : null, closing],
      ); // the DB trigger validates the transition and writes the history row
      if (b.stage === 'joined' && cur.job_requirement_id)
        await this.fillIfComplete(c, a, cur.job_requirement_id as string);
      await this.audit.record(
        c,
        a,
        'candidate.stage_change',
        'candidates',
        id,
        { stage: from },
        { stage: b.stage },
        b.reason,
      );
      if (b.stage === 'joined')
        await this.policyIncentive(c, a, id, await tenantToday(c, a.tenantId), false);
      return this.candView(a, await this.load(c, a, id));
    });
  }

  /** The company's incentive policy, applied once when a candidate joins. */
  private async policyIncentive(
    c: PoolClient,
    a: RequestAuth,
    candidateId: string,
    joinedOn: string,
    inHouse: boolean,
  ): Promise<void> {
    const earningId = await recordPolicyIncentive(c, {
      tenantId: a.tenantId,
      actorUserId: a.userId,
      candidateId,
      joinedOn,
      inHouse,
    });
    if (earningId)
      await this.audit.record(
        c,
        a,
        'recruiter.earning_record',
        'recruiter_earnings',
        earningId,
        null,
        { candidateId, kind: 'incentive', source: 'policy', status: 'pending' },
      );
    for (const id of await recordRuleRewards(c, {
      tenantId: a.tenantId,
      actorUserId: a.userId,
      candidateId,
      joinedOn,
    })) {
      await this.audit.record(c, a, 'recruiter.earning_record', 'recruiter_earnings', id, null, {
        candidateId,
        source: 'rule',
        status: 'eligible',
      });
    }
  }

  /** A requirement whose every opening has a joined candidate is filled. */
  private async fillIfComplete(
    c: PoolClient,
    a: RequestAuth,
    jobId: string,
    today?: string,
  ): Promise<void> {
    await c.query(
      `UPDATE job_requirements j SET status='filled', closed_at=COALESCE(closed_at,$3::date)
        WHERE j.tenant_id=$1 AND j.id=$2 AND j.status='open'
          AND (SELECT count(*) FROM candidates k WHERE k.tenant_id=j.tenant_id AND k.job_requirement_id=j.id AND k.current_stage='joined') >= j.openings`,
      [a.tenantId, jobId, today ?? (await tenantToday(c, a.tenantId))],
    );
  }

  /**
   * Daily calling: record how the last call went. It is logged as a call on the candidate's timeline, and a
   * call-back time becomes a follow-up. The pipeline stage is not touched.
   */
  async setCallStatus(a: RequestAuth, id: string, body: unknown): Promise<CandidateView> {
    const b = setCallStatus.parse(body);
    return this.db.run(ctxOf(a, 'call logged'), async (c) => {
      const cur = await this.load(c, a, id, true);
      if (cur.archived_at)
        throw new ApiError('invalid_state', 409, 'An archived candidate cannot be changed');
      if (b.callStatus === 'not_called') throw invalid('callStatus', 'choose how the call went');
      await c.query(
        `UPDATE candidates SET call_status=$3, last_called_at=now(), last_called_by=$4 WHERE tenant_id=$1 AND id=$2`,
        [a.tenantId, id, b.callStatus, a.userId],
      );
      const label = b.callStatus.replace(/_/g, ' ');
      await c.query(
        `INSERT INTO candidate_activities (tenant_id, candidate_id, activity_type, body, call_status, created_by) VALUES ($1,$2,'call',$3,$4,$5)`,
        [
          a.tenantId,
          id,
          b.note ? `Call: ${label}. ${b.note}` : `Call: ${label}`,
          b.callStatus,
          a.userId,
        ],
      );
      if (b.callBackAt) {
        await c.query(
          `INSERT INTO candidate_activities (tenant_id, candidate_id, activity_type, body, due_at, created_by) VALUES ($1,$2,'follow_up','Call back',$3,$4)`,
          [a.tenantId, id, b.callBackAt, a.userId],
        );
        await this.refreshFollowUp(c, a.tenantId, id);
      }
      return this.candView(a, await this.load(c, a, id));
    });
  }

  async history(a: RequestAuth, id: string): Promise<StageHistoryView[]> {
    return this.db.run(ctxOf(a), async (c) => {
      await this.load(c, a, id);
      return (
        await c.query(
          `SELECT id, from_stage, to_stage, reason, actor_user_id, changed_at FROM candidate_stage_history WHERE tenant_id=$1 AND candidate_id=$2 ORDER BY changed_at, id`,
          [a.tenantId, id],
        )
      ).rows.map((r) => ({
        id: r.id,
        fromStage: r.from_stage,
        toStage: r.to_stage,
        reason: r.reason,
        actorUserId: r.actor_user_id,
        changedAt: (r.changed_at as Date).toISOString(),
      }));
    });
  }

  // ---- activities ---------------------------------------------------------------------------------------------------
  private actView = (r: Row): ActivityView => ({
    id: r.id as string,
    type: r.activity_type as string,
    body: r.body as string,
    dueAt: iso(r.due_at as Date | null),
    completedAt: iso(r.completed_at as Date | null),
    createdBy: (r.created_by as string | null) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
    timeCorrected: !!r.time_corrected_at,
  });
  private async refreshFollowUp(
    c: PoolClient,
    tenantId: string,
    candidateId: string,
  ): Promise<void> {
    await c.query(
      `UPDATE candidates SET next_follow_up_at=(SELECT min(due_at) FROM candidate_activities WHERE tenant_id=$1 AND candidate_id=$2 AND activity_type='follow_up' AND completed_at IS NULL)
       WHERE tenant_id=$1 AND id=$2`,
      [tenantId, candidateId],
    );
  }
  async listActivities(a: RequestAuth, id: string): Promise<ActivityView[]> {
    return this.db.run(ctxOf(a), async (c) => {
      await this.load(c, a, id);
      return (
        await c.query(
          `SELECT id, activity_type, body, due_at, completed_at, created_by, created_at, time_corrected_at FROM candidate_activities WHERE tenant_id=$1 AND candidate_id=$2 ORDER BY created_at DESC, id`,
          [a.tenantId, id],
        )
      ).rows.map(this.actView);
    });
  }
  async addActivity(a: RequestAuth, id: string, body: unknown): Promise<ActivityView> {
    const b = addActivity.parse(body);
    return this.db.run(ctxOf(a), async (c) => {
      const cand = await this.load(c, a, id, true);
      if (cand.archived_at)
        throw new ApiError('invalid_state', 409, 'An archived candidate cannot be changed');
      const r = (
        await c.query(
          `INSERT INTO candidate_activities (tenant_id, candidate_id, activity_type, body, due_at, created_by) VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING id, activity_type, body, due_at, completed_at, created_by, created_at, time_corrected_at`,
          [a.tenantId, id, b.type, b.body, b.dueAt ?? null, a.userId],
        )
      ).rows[0]!;
      if (b.type === 'follow_up') await this.refreshFollowUp(c, a.tenantId, id);
      return this.actView(r);
    });
  }
  /**
   * Puts a logged call at the time it really happened. The system's own time is kept beside it, the change needs a
   * reason and is audited, and the candidate's "last called" follows the latest call.
   */
  async correctCallTime(a: RequestAuth, activityId: string, body: unknown): Promise<ActivityView> {
    const b = correctCallTime.parse(body);
    return this.db.run(ctxOf(a, b.reason), async (c) => {
      const cur = (
        await c.query<{ candidate_id: string; created_at: Date }>(
          `SELECT candidate_id, created_at FROM candidate_activities WHERE tenant_id=$1 AND id=$2 AND activity_type='call' FOR UPDATE`,
          [a.tenantId, activityId],
        )
      ).rows[0];
      if (!cur) throw notFound('call');
      await this.load(c, a, cur.candidate_id);
      if (Date.parse(b.at) > Date.now() + 60_000)
        throw invalid('at', 'a call cannot be in the future');
      const r = (
        await c.query(
          `UPDATE candidate_activities SET created_at=$3, original_created_at=COALESCE(original_created_at, created_at), time_corrected_at=now(), time_corrected_by=$4
          WHERE tenant_id=$1 AND id=$2 RETURNING id, activity_type, body, due_at, completed_at, created_by, created_at, time_corrected_at`,
          [a.tenantId, activityId, b.at, a.userId],
        )
      ).rows[0]!;
      await c.query(
        `UPDATE candidates SET last_called_at=(SELECT max(created_at) FROM candidate_activities WHERE tenant_id=$1 AND candidate_id=$2 AND activity_type='call')
          WHERE tenant_id=$1 AND id=$2 AND last_called_at IS NOT NULL`,
        [a.tenantId, cur.candidate_id],
      );
      await this.audit.record(
        c,
        a,
        'candidate.call_time_correct',
        'candidates',
        cur.candidate_id,
        { activityId, at: cur.created_at.toISOString() },
        { activityId, at: new Date(b.at).toISOString() },
        b.reason,
      );
      return this.actView(r);
    });
  }
  /**
   * A placed person left (resigned, did not turn up, was replaced). An incentive for this placement that was still
   * waiting for its eligibility date after that day is cancelled, and the recruiter is told. Approved entries are
   * left alone: a person voids those if the company's policy says so.
   */
  async placementEnded(a: RequestAuth, id: string, body: unknown): Promise<CandidateView> {
    const b = placementEnded.parse(body);
    return this.db.run(ctxOf(a, b.reason), async (c) => {
      const cur = await this.load(c, a, id, true);
      if (cur.current_stage !== 'joined')
        throw new ApiError(
          'invalid_state',
          409,
          'Only a candidate who has joined can be marked as having left',
        );
      const joined =
        (
          await c.query<{ d: string | null }>(
            `SELECT to_char((max(h.changed_at) AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date,'YYYY-MM-DD') AS d FROM candidate_stage_history h WHERE h.tenant_id=$1 AND h.candidate_id=$2 AND h.to_stage='joined'`,
            [a.tenantId, id],
          )
        ).rows[0]?.d ?? null;
      if (joined && b.leftOn < joined)
        throw invalid('leftOn', `cannot be before the joining date (${joined})`);
      if (b.leftOn > (await tenantToday(c, a.tenantId)))
        throw invalid('leftOn', 'cannot be in the future');
      await c.query(
        'UPDATE candidates SET left_on=$3, left_reason=$4 WHERE tenant_id=$1 AND id=$2',
        [a.tenantId, id, b.leftOn, b.reason],
      );
      const lost = (
        await c.query<{ id: string; user_id: string; title: string }>(
          `UPDATE recruiter_earnings SET status='void', void_reason=$4 WHERE tenant_id=$1 AND candidate_id=$2 AND kind='incentive' AND status='pending' AND eligible_on > $3::date RETURNING id, user_id, title`,
          [
            a.tenantId,
            id,
            b.leftOn,
            `Left on ${b.leftOn}, before completing the eligibility period: ${b.reason}`.slice(
              0,
              300,
            ),
          ],
        )
      ).rows;
      for (const e of lost) {
        await this.audit.record(
          c,
          a,
          'recruiter.earning_void',
          'recruiter_earnings',
          e.id,
          { status: 'pending' },
          { status: 'void' },
          b.reason,
        );
        await notify(c, {
          tenantId: a.tenantId,
          userIds: [e.user_id],
          eventKey: 'recruiter.earning_recorded',
          title: `Not eligible: ${e.title}`,
          body: 'The person left before completing the eligibility period, so this incentive was cancelled.',
          data: { earningId: e.id },
          dedupeKey: `earning-void:${e.id}`,
        });
      }
      await this.audit.record(
        c,
        a,
        'candidate.placement_end',
        'candidates',
        id,
        { leftOn: (cur.left_on as string | null) ?? null },
        { leftOn: b.leftOn, incentivesCancelled: lost.length },
        b.reason,
      );
      return this.candView(a, await this.load(c, a, id));
    });
  }
  /** Records that the candidate was told the company's notice about their details and agreed. Recorded once; never removed here. */
  async recordConsent(a: RequestAuth, id: string): Promise<CandidateView> {
    return this.db.run(ctxOf(a, 'candidate consent recorded'), async (c) => {
      const cur = await this.load(c, a, id, true);
      if (cur.archived_at)
        throw new ApiError('invalid_state', 409, 'An archived candidate cannot be changed');
      if (!cur.consent_at) {
        await c.query(
          'UPDATE candidates SET consent_at=now(), consent_by=$3 WHERE tenant_id=$1 AND id=$2',
          [a.tenantId, id, a.userId],
        );
        await this.audit.record(c, a, 'candidate.consent_record', 'candidates', id, null, {
          consent: true,
        });
      }
      return this.candView(a, await this.load(c, a, id));
    });
  }
  async completeActivity(a: RequestAuth, activityId: string): Promise<ActivityView> {
    return this.db.run(ctxOf(a), async (c) => {
      const cur = (
        await c.query<{ candidate_id: string; completed_at: Date | null }>(
          `SELECT candidate_id, completed_at FROM candidate_activities WHERE tenant_id=$1 AND id=$2 AND activity_type='follow_up' FOR UPDATE`,
          [a.tenantId, activityId],
        )
      ).rows[0];
      if (!cur) throw notFound('follow-up');
      if (cur.completed_at)
        throw new ApiError('invalid_state', 409, 'This follow-up is already completed');
      const r = (
        await c.query(
          `UPDATE candidate_activities SET completed_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING id, activity_type, body, due_at, completed_at, created_by, created_at, time_corrected_at`,
          [a.tenantId, activityId],
        )
      ).rows[0]!;
      await this.refreshFollowUp(c, a.tenantId, cur.candidate_id);
      return this.actView(r);
    });
  }

  // ---- conversion ---------------------------------------------------------------------------------------------------
  /** Selected candidate -> employee record (status 'onboarding'), one-to-one, with the stage moved to 'joined' in the same transaction. */
  async convert(
    a: RequestAuth,
    id: string,
    body: unknown,
  ): Promise<{ candidate: CandidateView; employeeId: string; employeeNumber: string }> {
    const b = convertCandidate.parse(body);
    if (!inBranchScope(a, { tenantId: a.tenantId, branchId: b.branchId }).allowed)
      throw notFound('branch');
    return this.db.run(ctxOf(a, 'converted to employee'), async (c) => {
      const cand = await this.load(c, a, id, true);
      if (cand.archived_at)
        throw new ApiError('invalid_state', 409, 'An archived candidate cannot be converted');
      if (cand.converted_employee_id)
        throw new ApiError('conflict', 409, 'This candidate has already been converted');
      if (cand.current_stage !== 'selected_offer')
        throw new ApiError(
          'invalid_state',
          409,
          'Only a candidate at the selected_offer stage can be converted',
        );
      if (
        !(
          await c.query('SELECT 1 FROM branches WHERE tenant_id=$1 AND id=$2', [
            a.tenantId,
            b.branchId,
          ])
        ).rows[0]
      )
        throw notFound('branch');
      const today = await tenantToday(c, a.tenantId);
      const number = (await c.query<{ n: string }>('SELECT app.next_employee_number() AS n'))
        .rows[0]!.n;
      const emp = (
        await c.query<{ id: string }>(
          `INSERT INTO employees (tenant_id, employee_number, first_name, last_name, work_email, personal_email, phone, branch_id, department_id, designation_id, manager_id,
                                employment_type, joined_at, created_by, employment_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'onboarding') RETURNING id`,
          [
            a.tenantId,
            number,
            cand.first_name,
            cand.last_name,
            b.workEmail ?? null,
            cand.email_normalized,
            cand.phone_normalized,
            b.branchId,
            b.departmentId ?? null,
            b.designationId ?? null,
            b.managerId ?? null,
            b.employmentType,
            b.joinedAt,
            a.userId,
          ],
        )
      ).rows[0]!;
      await c.query(
        `UPDATE candidates SET current_stage='joined', converted_employee_id=$3, next_follow_up_at=NULL WHERE tenant_id=$1 AND id=$2`,
        [a.tenantId, id, emp.id],
      );
      if (cand.job_requirement_id)
        await this.fillIfComplete(c, a, cand.job_requirement_id as string, today);
      await this.audit.record(
        c,
        a,
        'candidate.convert',
        'candidates',
        id,
        { stage: 'selected_offer' },
        { stage: 'joined', employeeId: emp.id, employeeNumber: number },
      );
      await this.policyIncentive(c, a, id, b.joinedAt, true);
      return {
        candidate: this.candView(a, await this.load(c, a, id)),
        employeeId: emp.id,
        employeeNumber: number,
      };
    });
  }
}
