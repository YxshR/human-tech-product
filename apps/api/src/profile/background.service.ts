import { Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  AssetView, EducationView, PreviousEmploymentView, ProfessionalView, addEducation, addPreviousEmployment, issueAsset, returnAsset, updateAsset,
} from '@convoy/contracts';
import { Database } from '../db';
import { RequestAuth } from '../auth/auth-context';
import { AuditService } from '../common/audit';
import { ApiError, notFound } from '../common/errors';
import { employeeFor, tenantToday } from '../common/employee-access';
import { notify } from '../common/notify';

const ctxOf = (a: RequestAuth, reason?: string) => ({ tenantId: a.tenantId, userId: a.userId, reason });
type Row = Record<string, unknown>;
const s = (v: unknown): string | null => (v as string | null) ?? null;

const ASSET = `SELECT id, employee_id, asset_type, description, serial_number, to_char(issued_on,'YYYY-MM-DD') AS issued_on, condition_on_issue,
  to_char(returned_on,'YYYY-MM-DD') AS returned_on, condition_on_return, acknowledged_at, quantity, imei2, accessories, asset_tag, imei, sim_number, sim_carrier, iccid,
  to_char(due_back_on,'YYYY-MM-DD') AS due_back_on, to_char(sim_deactivated_on,'YYYY-MM-DD') AS sim_deactivated_on,
  (returned_on IS NULL AND due_back_on < (now() AT TIME ZONE (SELECT timezone FROM tenants WHERE id=employee_assets.tenant_id))::date) AS overdue FROM employee_assets`;
const assetView = (r: Row): AssetView => ({
  id: r.id as string, employeeId: r.employee_id as string, assetType: r.asset_type as string, description: s(r.description), serialNumber: s(r.serial_number),
  issuedOn: r.issued_on as string, conditionOnIssue: s(r.condition_on_issue), returnedOn: s(r.returned_on), conditionOnReturn: s(r.condition_on_return),
  acknowledgedAt: r.acknowledged_at ? (r.acknowledged_at as Date).toISOString() : null,
  quantity: (r.quantity as number) ?? 1, imei2: s(r.imei2), accessories: s(r.accessories), assetTag: s(r.asset_tag), imei: s(r.imei), simNumber: s(r.sim_number), simCarrier: s(r.sim_carrier), iccid: s(r.iccid),
  dueBackOn: s(r.due_back_on), simDeactivatedOn: s(r.sim_deactivated_on), overdue: !!r.overdue,
});
const EDU = `SELECT id, employee_id, level, qualification, institution, board_university, year_of_passing, score FROM employee_education`;
const eduView = (r: Row): EducationView => ({
  id: r.id as string, employeeId: r.employee_id as string, level: r.level as string, qualification: r.qualification as string, institution: r.institution as string,
  boardUniversity: s(r.board_university), yearOfPassing: (r.year_of_passing as number | null) ?? null, score: s(r.score),
});
const JOB = `SELECT id, employee_id, employer_name, designation, to_char(from_date,'YYYY-MM-DD') AS from_date, to_char(to_date,'YYYY-MM-DD') AS to_date,
  reason_for_leaving, reference_name, reference_phone FROM employee_previous_employment`;
const jobView = (r: Row): PreviousEmploymentView => ({
  id: r.id as string, employeeId: r.employee_id as string, employerName: r.employer_name as string, designation: s(r.designation), fromDate: r.from_date as string,
  toDate: r.to_date as string, reasonForLeaving: s(r.reason_for_leaving), referenceName: s(r.reference_name), referencePhone: s(r.reference_phone),
});

/**
 * The parts of an employee's profile beyond the core record: company assets in their hands (with their undertaking),
 * education and previous employment. HR keeps all of it; an employee reads their own, confirms receipt of their
 * assets, and may add their own education and work history.
 */
@Injectable()
export class BackgroundService {
  constructor(@Inject(Database) private readonly db: Database, @Inject(AuditService) private readonly audit: AuditService) {}

  // ---- professional details -----------------------------------------------------------------------------------------
  async professional(a: RequestAuth, employeeId: string): Promise<ProfessionalView> {
    return this.db.run(ctxOf(a), async (c) => {
      await employeeFor(c, a, employeeId, 'employee.read', { allowOwn: 'profile.read_own' });
      const r = (await c.query(
        `SELECT e.id, e.employee_number, trim(e.first_name || ' ' || COALESCE(e.last_name,'')) AS name, e.work_email, e.office_phone, e.employment_type, e.employment_status,
                to_char(e.joined_at,'YYYY-MM-DD') AS joined_at, b.name AS branch, d.name AS department, g.name AS designation,
                NULLIF(trim(COALESCE(m.first_name,'') || ' ' || COALESCE(m.last_name,'')), '') AS manager, m.work_email AS manager_email
           FROM employees e
           LEFT JOIN branches b ON b.tenant_id=e.tenant_id AND b.id=e.branch_id
           LEFT JOIN departments d ON d.tenant_id=e.tenant_id AND d.id=e.department_id
           LEFT JOIN designations g ON g.tenant_id=e.tenant_id AND g.id=e.designation_id
           LEFT JOIN employees m ON m.tenant_id=e.tenant_id AND m.id=e.manager_id
          WHERE e.tenant_id=$1 AND e.id=$2`, [a.tenantId, employeeId])).rows[0]!;
      return {
        employeeId, employeeNumber: r.employee_number, name: r.name, workEmail: s(r.work_email), officePhone: s(r.office_phone), employmentType: r.employment_type,
        employmentStatus: r.employment_status, joinedAt: s(r.joined_at), branch: s(r.branch), department: s(r.department), designation: s(r.designation), manager: s(r.manager), managerEmail: s(r.manager_email),
      };
    });
  }

  // ---- assets -------------------------------------------------------------------------------------------------------
  async listAssets(a: RequestAuth, employeeId: string): Promise<AssetView[]> {
    return this.db.run(ctxOf(a), async (c) => {
      await employeeFor(c, a, employeeId, 'employee.read', { allowOwn: 'profile.read_own' });
      return (await c.query(`${ASSET} WHERE tenant_id=$1 AND employee_id=$2 ORDER BY returned_on NULLS FIRST, issued_on DESC, created_at DESC`, [a.tenantId, employeeId])).rows.map(assetView);
    });
  }
  async issueAsset(a: RequestAuth, employeeId: string, body: unknown): Promise<AssetView> {
    const b = issueAsset.parse(body);
    return this.db.run(ctxOf(a, 'asset issued'), async (c) => {
      const e = await employeeFor(c, a, employeeId, 'asset.manage');
      if (['archived', 'exited'].includes(e.employment_status)) throw new ApiError('invalid_state', 409, `A ${e.employment_status} employee cannot be issued an asset`);
      const r = (await c.query(
        `INSERT INTO employee_assets (tenant_id, employee_id, asset_type, description, serial_number, issued_on, condition_on_issue, issued_by, asset_tag, imei, sim_number, sim_carrier, iccid, quantity, imei2, accessories, due_back_on)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
        [a.tenantId, employeeId, b.assetType, b.description ?? null, b.serialNumber ?? null, b.issuedOn, b.conditionOnIssue ?? null, a.userId,
          b.assetTag ?? null, b.imei ?? null, b.simNumber ?? null, b.simCarrier ?? null, b.iccid ?? null, b.quantity, b.imei2 ?? null, b.accessories ?? null, b.dueBackOn ?? null])).rows[0]!;
      await this.audit.record(c, a, 'asset.issue', 'employee_assets', r.id, null, { employeeId, assetType: b.assetType });
      if (e.user_id && e.user_id !== a.userId) {
        await notify(c, { tenantId: a.tenantId, userIds: [e.user_id], eventKey: 'asset.issued', title: `Please confirm you received: ${b.assetType.replace(/_/g, ' ')}`,
          body: 'Open your profile, check the details and confirm receipt.', data: { assetId: r.id }, dedupeKey: `asset-issued:${r.id}` });
      }
      return assetView((await c.query(`${ASSET} WHERE tenant_id=$1 AND id=$2`, [a.tenantId, r.id])).rows[0]!);
    });
  }
  private async lockAsset(c: PoolClient, a: RequestAuth, id: string): Promise<Row> {
    const r = (await c.query(`${ASSET} WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [a.tenantId, id])).rows[0];
    if (!r) throw notFound('asset');
    return r;
  }
  /** When an item is due back, and the day a SIM was switched off. Neither can be before the item was issued. */
  async updateAsset(a: RequestAuth, id: string, body: unknown): Promise<AssetView> {
    const b = updateAsset.parse(body);
    return this.db.run(ctxOf(a, 'asset updated'), async (c) => {
      const cur = await this.lockAsset(c, a, id);
      await employeeFor(c, a, cur.employee_id as string, 'asset.manage');
      const issued = cur.issued_on as string;
      if (b.dueBackOn && b.dueBackOn < issued) throw new ApiError('validation_failed', 422, 'An item cannot be due back before it was issued', [{ path: 'dueBackOn', message: 'before the issue date' }]);
      if (b.simDeactivatedOn !== undefined) {
        if (cur.asset_type !== 'sim_card' && !cur.sim_number && !cur.iccid) throw new ApiError('validation_failed', 422, 'This item has no SIM to switch off', [{ path: 'simDeactivatedOn', message: 'no SIM on this item' }]);
        if (b.simDeactivatedOn && b.simDeactivatedOn < issued) throw new ApiError('validation_failed', 422, 'A SIM cannot be switched off before it was issued', [{ path: 'simDeactivatedOn', message: 'before the issue date' }]);
        if (b.simDeactivatedOn && b.simDeactivatedOn > (await tenantToday(c, a.tenantId))) throw new ApiError('validation_failed', 422, 'The date cannot be in the future', [{ path: 'simDeactivatedOn', message: 'in the future' }]);
      }
      await c.query(
        `UPDATE employee_assets SET due_back_on=CASE WHEN $3::boolean THEN $4::date ELSE due_back_on END, sim_deactivated_on=CASE WHEN $5::boolean THEN $6::date ELSE sim_deactivated_on END WHERE tenant_id=$1 AND id=$2`,
        [a.tenantId, id, 'dueBackOn' in b, b.dueBackOn ?? null, 'simDeactivatedOn' in b, b.simDeactivatedOn ?? null]);
      await this.audit.record(c, a, 'asset.update', 'employee_assets', id, { dueBackOn: cur.due_back_on ?? null, simDeactivatedOn: cur.sim_deactivated_on ?? null }, b);
      return assetView((await c.query(`${ASSET} WHERE tenant_id=$1 AND id=$2`, [a.tenantId, id])).rows[0]!);
    });
  }
  async returnAsset(a: RequestAuth, id: string, body: unknown): Promise<AssetView> {
    const b = returnAsset.parse(body);
    return this.db.run(ctxOf(a, 'asset returned'), async (c) => {
      const cur = await this.lockAsset(c, a, id);
      await employeeFor(c, a, cur.employee_id as string, 'asset.manage');
      if (cur.returned_on) throw new ApiError('invalid_state', 409, 'This asset has already been returned');
      if (b.returnedOn < (cur.issued_on as string)) throw new ApiError('validation_failed', 422, 'An asset cannot come back before it was issued', [{ path: 'returnedOn', message: 'before the issue date' }]);
      await c.query('UPDATE employee_assets SET returned_on=$3, condition_on_return=$4 WHERE tenant_id=$1 AND id=$2', [a.tenantId, id, b.returnedOn, b.conditionOnReturn ?? null]);
      await this.audit.record(c, a, 'asset.return', 'employee_assets', id, null, { returnedOn: b.returnedOn });
      return assetView((await c.query(`${ASSET} WHERE tenant_id=$1 AND id=$2`, [a.tenantId, id])).rows[0]!);
    });
  }
  /** The employee's undertaking: "I have received this and will look after it." Only the holder can give it. */
  async acknowledgeAsset(a: RequestAuth, id: string): Promise<AssetView> {
    return this.db.run(ctxOf(a, 'asset acknowledged'), async (c) => {
      const cur = await this.lockAsset(c, a, id);
      if (!a.employeeId || cur.employee_id !== a.employeeId) throw notFound('asset');
      if (cur.returned_on) throw new ApiError('invalid_state', 409, 'This asset has already been returned');
      if (cur.acknowledged_at) return assetView(cur);
      await c.query('UPDATE employee_assets SET acknowledged_at=now(), acknowledged_by=$3 WHERE tenant_id=$1 AND id=$2', [a.tenantId, id, a.userId]);
      await this.audit.record(c, a, 'asset.acknowledge', 'employee_assets', id, null, null);
      return assetView((await c.query(`${ASSET} WHERE tenant_id=$1 AND id=$2`, [a.tenantId, id])).rows[0]!);
    });
  }

  // ---- education and previous employment ----------------------------------------------------------------------------
  /** HR with employee.update may edit anyone in scope; an employee may edit their own with profile.update_own_background. */
  private editable(c: PoolClient, a: RequestAuth, employeeId: string) {
    return employeeFor(c, a, employeeId, 'employee.update', { allowOwn: 'profile.update_own_background' });
  }
  async listEducation(a: RequestAuth, employeeId: string): Promise<EducationView[]> {
    return this.db.run(ctxOf(a), async (c) => {
      await employeeFor(c, a, employeeId, 'employee.read', { allowOwn: 'profile.read_own' });
      return (await c.query(`${EDU} WHERE tenant_id=$1 AND employee_id=$2 ORDER BY year_of_passing NULLS LAST, created_at`, [a.tenantId, employeeId])).rows.map(eduView);
    });
  }
  async addEducation(a: RequestAuth, employeeId: string, body: unknown): Promise<EducationView> {
    const b = addEducation.parse(body);
    return this.db.run(ctxOf(a, 'education added'), async (c) => {
      await this.editable(c, a, employeeId);
      const n = (await c.query<{ n: number }>('SELECT count(*)::int n FROM employee_education WHERE tenant_id=$1 AND employee_id=$2', [a.tenantId, employeeId])).rows[0]!.n;
      if (n >= 20) throw new ApiError('conflict', 409, 'At most 20 education entries can be recorded');
      const r = (await c.query(
        `INSERT INTO employee_education (tenant_id, employee_id, level, qualification, institution, board_university, year_of_passing, score, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [a.tenantId, employeeId, b.level, b.qualification, b.institution, b.boardUniversity ?? null, b.yearOfPassing ?? null, b.score ?? null, a.userId])).rows[0]!;
      await this.audit.record(c, a, 'employee.education_add', 'employees', employeeId, null, { educationId: r.id, level: b.level });
      return eduView((await c.query(`${EDU} WHERE tenant_id=$1 AND id=$2`, [a.tenantId, r.id])).rows[0]!);
    });
  }
  async removeEducation(a: RequestAuth, id: string): Promise<void> {
    await this.db.run(ctxOf(a, 'education removed'), async (c) => {
      const r = (await c.query<{ employee_id: string }>('SELECT employee_id FROM employee_education WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [a.tenantId, id])).rows[0];
      if (!r) throw notFound('education entry');
      await this.editable(c, a, r.employee_id);
      if ((await c.query('SELECT 1 FROM employee_documents WHERE tenant_id=$1 AND education_id=$2', [a.tenantId, id])).rows[0]) {
        throw new ApiError('conflict', 409, 'A certificate is attached to this entry. Ask HR to remove the document first.');
      }
      await c.query('DELETE FROM employee_education WHERE tenant_id=$1 AND id=$2', [a.tenantId, id]);
      await this.audit.record(c, a, 'employee.education_remove', 'employees', r.employee_id, { educationId: id }, null);
    });
  }

  async listEmployment(a: RequestAuth, employeeId: string): Promise<PreviousEmploymentView[]> {
    return this.db.run(ctxOf(a), async (c) => {
      await employeeFor(c, a, employeeId, 'employee.read', { allowOwn: 'profile.read_own' });
      return (await c.query(`${JOB} WHERE tenant_id=$1 AND employee_id=$2 ORDER BY to_date DESC, created_at`, [a.tenantId, employeeId])).rows.map(jobView);
    });
  }
  async addEmployment(a: RequestAuth, employeeId: string, body: unknown): Promise<PreviousEmploymentView> {
    const b = addPreviousEmployment.parse(body);
    return this.db.run(ctxOf(a, 'previous employment added'), async (c) => {
      const e = await this.editable(c, a, employeeId);
      if (e.joined_at && b.fromDate > e.joined_at) throw new ApiError('validation_failed', 422, 'Previous employment must start before joining this company', [{ path: 'fromDate', message: 'after the joining date' }]);
      const n = (await c.query<{ n: number }>('SELECT count(*)::int n FROM employee_previous_employment WHERE tenant_id=$1 AND employee_id=$2', [a.tenantId, employeeId])).rows[0]!.n;
      if (n >= 20) throw new ApiError('conflict', 409, 'At most 20 previous employers can be recorded');
      const r = (await c.query(
        `INSERT INTO employee_previous_employment (tenant_id, employee_id, employer_name, designation, from_date, to_date, reason_for_leaving, reference_name, reference_phone, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [a.tenantId, employeeId, b.employerName, b.designation ?? null, b.fromDate, b.toDate, b.reasonForLeaving ?? null, b.referenceName ?? null, b.referencePhone ?? null, a.userId])).rows[0]!;
      await this.audit.record(c, a, 'employee.previous_employment_add', 'employees', employeeId, null, { previousEmploymentId: r.id });   // no names or phones in the log
      return jobView((await c.query(`${JOB} WHERE tenant_id=$1 AND id=$2`, [a.tenantId, r.id])).rows[0]!);
    });
  }
  async removeEmployment(a: RequestAuth, id: string): Promise<void> {
    await this.db.run(ctxOf(a, 'previous employment removed'), async (c) => {
      const r = (await c.query<{ employee_id: string }>('SELECT employee_id FROM employee_previous_employment WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [a.tenantId, id])).rows[0];
      if (!r) throw notFound('employment entry');
      await this.editable(c, a, r.employee_id);
      if ((await c.query('SELECT 1 FROM employee_documents WHERE tenant_id=$1 AND previous_employment_id=$2', [a.tenantId, id])).rows[0]) {
        throw new ApiError('conflict', 409, 'A document is attached to this entry. Ask HR to remove the document first.');
      }
      await c.query('DELETE FROM employee_previous_employment WHERE tenant_id=$1 AND id=$2', [a.tenantId, id]);
      await this.audit.record(c, a, 'employee.previous_employment_remove', 'employees', r.employee_id, { previousEmploymentId: id }, null);
    });
  }

}
