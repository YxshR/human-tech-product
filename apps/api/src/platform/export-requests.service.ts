import { Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { hasPermission } from '@convoy/authz';
import {
  ExportRequestView,
  ReportKey,
  createExportRequest,
  decideExportRequest,
  reportFilters,
} from '@convoy/contracts';
import { Database } from '../db';
import { RequestAuth } from '../auth/auth-context';
import { AuditService } from '../common/audit';
import { ApiError, forbidden, notFound } from '../common/errors';
import { notify } from '../common/notify';
import { ReportsService, canAskToExport } from './reports.service';

const APPROVAL_WINDOW_MS = 24 * 3600_000;
const ctxOf = (a: RequestAuth, reason?: string) => ({
  tenantId: a.tenantId,
  userId: a.userId,
  reason,
});

interface Row {
  id: string;
  report_key: string;
  filters: unknown;
  status: ExportRequestView['status'];
  requested_by: string;
  requester_name: string;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_comment: string | null;
  approved_until: Date | null;
  created_at: Date;
}
const SELECT = `SELECT r.id, r.report_key, r.filters, r.status, r.requested_by, ru.display_name AS requester_name, du.display_name AS decided_by_name,
       r.decided_at, r.decision_comment, r.approved_until, r.created_at
  FROM export_requests r JOIN users ru ON ru.id=r.requested_by LEFT JOIN users du ON du.id=r.decided_by`;

/** Who can decide a request: people above the requester in the reporting line who hold the approval power, plus company administrators. */
interface Approvers {
  nearest: string[];
  canDecide: Set<string>;
}

/**
 * Export requests. Someone who may only ask (candidate.export_request) cannot download a candidate export straight away:
 * they ask, a person above them in the reporting line (holding candidate.export_approve) decides, and the requester then
 * downloads it once within 24 hours. If nobody above them holds the power, any holder can decide.
 */
@Injectable()
export class ExportRequestsService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  private view(r: Row, approverNames: string[]): ExportRequestView {
    return {
      id: r.id,
      reportKey: r.report_key,
      status: r.status,
      requestedById: r.requested_by,
      requestedByName: r.requester_name,
      createdAt: r.created_at.toISOString(),
      decidedByName: r.decided_by_name,
      decidedAt: r.decided_at?.toISOString() ?? null,
      comment: r.decision_comment,
      approvedUntil: r.approved_until?.toISOString() ?? null,
      approverNames,
    };
  }

  /** Users with an active membership and the approval power in this company. */
  private async holders(
    c: PoolClient,
    tenantId: string,
    exceptUserId: string,
  ): Promise<Array<{ id: string; name: string; admin: boolean }>> {
    return (
      await c.query<{ id: string; name: string; admin: boolean }>(
        `SELECT u.id, u.display_name AS name,
              EXISTS (SELECT 1 FROM membership_roles m2 JOIN role_permissions p2 ON p2.tenant_id=m2.tenant_id AND p2.role_id=m2.role_id AND p2.permission_key='role.manage'
                       WHERE m2.tenant_id=m.tenant_id AND m2.user_id=m.user_id) AS admin
         FROM tenant_memberships m JOIN users u ON u.id=m.user_id
        WHERE m.tenant_id=$1 AND m.status='active' AND m.user_id<>$2
          AND EXISTS (SELECT 1 FROM membership_roles mr JOIN role_permissions rp ON rp.tenant_id=mr.tenant_id AND rp.role_id=mr.role_id AND rp.permission_key='candidate.export_approve'
                       WHERE mr.tenant_id=m.tenant_id AND mr.user_id=m.user_id)
        ORDER BY u.display_name`,
        [tenantId, exceptUserId],
      )
    ).rows;
  }

  private async approversFor(
    c: PoolClient,
    tenantId: string,
    requesterId: string,
  ): Promise<{ a: Approvers; names: Map<string, string> }> {
    const holders = await this.holders(c, tenantId, requesterId);
    const names = new Map(holders.map((h) => [h.id, h.name]));
    const isHolder = new Set(holders.map((h) => h.id));
    // Walk up the reporting line from the requester; the first rows are the nearest bosses.
    const chain = (
      await c.query<{ user_id: string | null; depth: number }>(
        `WITH RECURSIVE up(emp_id, depth) AS (
         SELECT e.manager_id, 1 FROM employees e WHERE e.tenant_id=$1 AND e.user_id=$2 AND e.manager_id IS NOT NULL
         UNION ALL
         SELECT m.manager_id, up.depth + 1 FROM up JOIN employees m ON m.tenant_id=$1 AND m.id=up.emp_id WHERE m.manager_id IS NOT NULL AND up.depth < 30)
       SELECT m.user_id, up.depth FROM up JOIN employees m ON m.tenant_id=$1 AND m.id=up.emp_id ORDER BY up.depth`,
        [tenantId, requesterId],
      )
    ).rows;
    const above = chain
      .filter((r) => r.user_id && isHolder.has(r.user_id))
      .map((r) => r.user_id as string);
    const admins = holders.filter((h) => h.admin).map((h) => h.id);
    if (above.length > 0)
      return { a: { nearest: [above[0]!], canDecide: new Set([...above, ...admins]) }, names };
    // Nobody above holds the power (or the requester has no manager): any holder may decide.
    return {
      a: { nearest: holders.map((h) => h.id), canDecide: new Set(holders.map((h) => h.id)) },
      names,
    };
  }

  private async nameList(c: PoolClient, tenantId: string, requesterId: string): Promise<string[]> {
    const { a, names } = await this.approversFor(c, tenantId, requesterId);
    return a.nearest
      .slice(0, 5)
      .map((id) => names.get(id) ?? '')
      .filter(Boolean);
  }

  async create(a: RequestAuth, body: unknown): Promise<ExportRequestView> {
    const b = createExportRequest.parse(body);
    if (hasPermission(a, 'candidate.export'))
      throw new ApiError(
        'invalid_state',
        409,
        'You can export this directly, no approval is needed',
      );
    if (!canAskToExport(a, b.reportKey as ReportKey))
      throw forbidden('You cannot ask for this export');
    return this.db.run(ctxOf(a, 'export requested'), async (c) => {
      const open = (
        await c.query(
          `SELECT 1 FROM export_requests WHERE tenant_id=$1 AND requested_by=$2 AND report_key=$3 AND status='pending'`,
          [a.tenantId, a.userId, b.reportKey],
        )
      ).rows[0];
      if (open)
        throw new ApiError('conflict', 409, 'You already have a request waiting for this export');
      const filters = reportFilters.parse(b.filters);
      const { a: who } = await this.approversFor(c, a.tenantId, a.userId);
      if (who.nearest.length === 0)
        throw new ApiError(
          'invalid_state',
          409,
          'Nobody in the company can approve exports yet; ask your administrator',
        );
      const id = (
        await c.query<{ id: string }>(
          'INSERT INTO export_requests (tenant_id, report_key, filters, requested_by) VALUES ($1,$2,$3,$4) RETURNING id',
          [a.tenantId, b.reportKey, JSON.stringify(filters), a.userId],
        )
      ).rows[0]!.id;
      const me = (
        await c.query<{ n: string }>('SELECT display_name AS n FROM users WHERE id=$1', [a.userId])
      ).rows[0]!.n;
      await notify(c, {
        tenantId: a.tenantId,
        userIds: who.nearest,
        eventKey: 'export.requested',
        dedupeKey: `export-request:${id}`,
        title: `${me} is asking to export ${b.reportKey === 'placements' ? 'placements' : 'candidates'}`,
        body: 'Open Export requests to approve or reject.',
        data: { exportRequestId: id, href: '/export-requests' },
      });
      await this.audit.record(c, a, 'export_request.create', 'export_requests', id, null, {
        report: b.reportKey,
      });
      return this.get(c, a, id);
    });
  }

  private async load(c: PoolClient, a: RequestAuth, id: string, lock = false): Promise<Row> {
    const r = (
      await c.query<Row>(
        `${SELECT} WHERE r.tenant_id=$1 AND r.id=$2${lock ? ' FOR UPDATE OF r' : ''}`,
        [a.tenantId, id],
      )
    ).rows[0];
    if (!r) throw notFound('export request');
    return r;
  }
  private async get(c: PoolClient, a: RequestAuth, id: string): Promise<ExportRequestView> {
    const r = await this.load(c, a, id);
    return this.view(
      r,
      r.status === 'pending' ? await this.nameList(c, a.tenantId, r.requested_by) : [],
    );
  }

  /** mine: the caller's own requests. inbox: pending requests the caller may decide. */
  async list(a: RequestAuth, box: 'mine' | 'inbox'): Promise<ExportRequestView[]> {
    return this.db.run(ctxOf(a), async (c) => {
      if (box === 'mine') {
        const rows = (
          await c.query<Row>(
            `${SELECT} WHERE r.tenant_id=$1 AND r.requested_by=$2 ORDER BY r.created_at DESC LIMIT 50`,
            [a.tenantId, a.userId],
          )
        ).rows;
        const out: ExportRequestView[] = [];
        for (const r of rows)
          out.push(
            this.view(
              r,
              r.status === 'pending' ? await this.nameList(c, a.tenantId, r.requested_by) : [],
            ),
          );
        return out;
      }
      if (!hasPermission(a, 'candidate.export_approve')) return [];
      const rows = (
        await c.query<Row>(
          `${SELECT} WHERE r.tenant_id=$1 AND r.status='pending' AND r.requested_by<>$2 ORDER BY r.created_at LIMIT 100`,
          [a.tenantId, a.userId],
        )
      ).rows;
      const out: ExportRequestView[] = [];
      for (const r of rows) {
        const { a: who } = await this.approversFor(c, a.tenantId, r.requested_by);
        if (who.canDecide.has(a.userId)) out.push(this.view(r, []));
      }
      return out;
    });
  }

  async decide(a: RequestAuth, id: string, body: unknown): Promise<ExportRequestView> {
    const b = decideExportRequest.parse(body);
    if (!hasPermission(a, 'candidate.export_approve')) throw forbidden();
    return this.db.run(ctxOf(a, `export request ${b.decision}`), async (c) => {
      const r = await this.load(c, a, id, true);
      if (r.status !== 'pending')
        throw new ApiError('invalid_state', 409, 'This request was already dealt with');
      if (r.requested_by === a.userId) throw forbidden('You cannot decide your own request');
      const { a: who } = await this.approversFor(c, a.tenantId, r.requested_by);
      // Not above the requester (and not an administrator): to this person the request does not exist.
      if (!who.canDecide.has(a.userId)) throw notFound('export request');
      const approve = b.decision === 'approve';
      await c.query(
        `UPDATE export_requests SET status=$3, decided_by=$4, decided_at=now(), decision_comment=$5, approved_until=$6 WHERE tenant_id=$1 AND id=$2`,
        [
          a.tenantId,
          id,
          approve ? 'approved' : 'rejected',
          a.userId,
          b.comment ?? null,
          approve ? new Date(Date.now() + APPROVAL_WINDOW_MS) : null,
        ],
      );
      await notify(c, {
        tenantId: a.tenantId,
        userIds: [r.requested_by],
        eventKey: approve ? 'export.approved' : 'export.rejected',
        dedupeKey: `export-decision:${id}`,
        title: approve
          ? 'Your export was approved. Download it within 24 hours.'
          : 'Your export request was rejected',
        body: b.comment,
        data: { exportRequestId: id, href: '/export-requests' },
      });
      await this.audit.record(
        c,
        a,
        `export_request.${b.decision}`,
        'export_requests',
        id,
        { status: 'pending' },
        { status: approve ? 'approved' : 'rejected' },
        b.comment,
      );
      return this.get(c, a, id);
    });
  }

  async cancel(a: RequestAuth, id: string): Promise<ExportRequestView> {
    return this.db.run(ctxOf(a, 'export request cancelled'), async (c) => {
      const r = await this.load(c, a, id, true);
      if (r.requested_by !== a.userId) throw notFound('export request');
      if (r.status !== 'pending')
        throw new ApiError('invalid_state', 409, 'Only a waiting request can be withdrawn');
      await c.query(`UPDATE export_requests SET status='cancelled' WHERE tenant_id=$1 AND id=$2`, [
        a.tenantId,
        id,
      ]);
      await this.audit.record(c, a, 'export_request.cancel', 'export_requests', id, null, null);
      return this.get(c, a, id);
    });
  }

  /** The requester collects an approved export: once, and only while the approval lasts. */
  async download(a: RequestAuth, id: string): Promise<{ downloadUrl: string }> {
    return this.db.run(ctxOf(a, 'approved export downloaded'), async (c) => {
      const r = await this.load(c, a, id, true);
      if (r.requested_by !== a.userId) throw notFound('export request');
      if (r.status === 'downloaded')
        throw new ApiError(
          'invalid_state',
          409,
          'This export was already downloaded. Ask again if you need it once more.',
        );
      if (r.status !== 'approved')
        throw new ApiError('invalid_state', 409, 'This request is not approved');
      if (!r.approved_until || r.approved_until.getTime() < Date.now())
        throw new ApiError('invalid_state', 409, 'The approval has run out. Ask again.');
      const built = await this.reports.buildApprovedExport(
        c,
        a,
        r.report_key as ReportKey,
        reportFilters.parse(r.filters),
      );
      await c.query(
        `UPDATE export_requests SET status='downloaded', export_job_id=$3 WHERE tenant_id=$1 AND id=$2`,
        [a.tenantId, id, built.id],
      );
      await this.audit.record(c, a, 'export_request.download', 'export_requests', id, null, {
        exportJobId: built.id,
      });
      return { downloadUrl: built.downloadUrl };
    });
  }
}
