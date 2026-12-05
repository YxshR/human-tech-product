import { Inject, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { ROLE_KEYS, ROLES, type RoleKey } from '@convoy/authz';
import {
  AudiencePreview, BroadcastView, NOTIFICATION_EVENTS, NotificationTemplateView, audience as audienceSchema, saveMessageTemplate, sendNotification, setEventTemplate,
} from '@convoy/contracts';
import { Database } from '../db';
import { RequestAuth } from '../auth/auth-context';
import { AuditService } from '../common/audit';
import { notify } from '../common/notify';
import { ApiError, forbidden, notFound } from '../common/errors';

type Row = Record<string, unknown>;
type Audience = { type: 'user' | 'department' | 'branch' | 'role'; id: string };
const ctxOf = (a: RequestAuth, reason?: string) => ({ tenantId: a.tenantId, userId: a.userId, reason });
const invalid = (path: string, message: string) => new ApiError('validation_failed', 422, message, [{ path, message }]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Automatic notifications whose wording a company may change. A hand-written message has no wording of ours to change. */
const EVENT_KEYS = NOTIFICATION_EVENTS.filter((k) => k !== 'announcement') as readonly string[];
/** The most people one hand-written message may reach. */
const MAX_RECIPIENTS = 2000;
const tpl = (r: Row): NotificationTemplateView => ({
  id: r.id as string, eventKey: (r.event_key as string | null) ?? null, name: r.name as string, title: r.title as string, body: (r.body as string | null) ?? null,
  active: r.active as boolean, updatedAt: (r.updated_at as Date).toISOString(),
});

/**
 * What an administrator does with notifications: reword the automatic ones, keep messages to send again, and send a
 * message to one person, a department, a branch or everyone holding a role. There is no "everyone in the company"
 * audience on purpose. Reading notifications stays self-only (NotificationsService).
 */
@Injectable()
export class NotificationAdminService {
  constructor(@Inject(Database) private readonly db: Database, @Inject(AuditService) private readonly audit: AuditService) {}

  async templates(a: RequestAuth): Promise<NotificationTemplateView[]> {
    return this.db.run(ctxOf(a), async (c) => (await c.query('SELECT * FROM notification_templates WHERE tenant_id=$1 ORDER BY event_key NULLS LAST, name', [a.tenantId])).rows.map(tpl));
  }
  /** The company's wording for one kind of automatic notification. {title} and {details} stand for Convoy's own text. */
  async setEventTemplate(a: RequestAuth, key: string, body: unknown): Promise<NotificationTemplateView> {
    if (!EVENT_KEYS.includes(key)) throw notFound('notification type');
    const b = setEventTemplate.parse(body);
    return this.db.run(ctxOf(a, 'notification wording changed'), async (c) => {
      const before = (await c.query('SELECT title, body, active FROM notification_templates WHERE tenant_id=$1 AND event_key=$2 FOR UPDATE', [a.tenantId, key])).rows[0] ?? null;
      const r = (await c.query(
        `INSERT INTO notification_templates (tenant_id, event_key, name, title, body, active, updated_by) VALUES ($1,$2,$2,$3,$4,$5,$6)
         ON CONFLICT (tenant_id, event_key) WHERE event_key IS NOT NULL DO UPDATE SET title=EXCLUDED.title, body=EXCLUDED.body, active=EXCLUDED.active, updated_by=EXCLUDED.updated_by RETURNING *`,
        [a.tenantId, key, b.title, b.body ?? null, b.active, a.userId])).rows[0]!;
      await this.audit.record(c, a, 'notification_template.set', 'notification_templates', r.id as string, before, { eventKey: key, title: b.title, body: b.body ?? null, active: b.active });
      return tpl(r);
    });
  }
  async saveMessage(a: RequestAuth, body: unknown): Promise<NotificationTemplateView> {
    const b = saveMessageTemplate.parse(body);
    return this.db.run(ctxOf(a, 'message template saved'), async (c) => {
      const n = (await c.query<{ n: number }>('SELECT count(*)::int n FROM notification_templates WHERE tenant_id=$1 AND event_key IS NULL', [a.tenantId])).rows[0]!.n;
      if (n >= 100) throw new ApiError('conflict', 409, 'You have 100 saved messages. Delete some before adding more.');
      const r = (await c.query('INSERT INTO notification_templates (tenant_id, name, title, body, updated_by) VALUES ($1,$2,$3,$4,$5) RETURNING *', [a.tenantId, b.name, b.title, b.body ?? null, a.userId])).rows[0]!;
      await this.audit.record(c, a, 'notification_template.create', 'notification_templates', r.id as string, null, { name: b.name });
      return tpl(r);
    });
  }
  /** Deleting the wording of an automatic notification puts Convoy's own text back. */
  async removeTemplate(a: RequestAuth, id: string): Promise<void> {
    await this.db.run(ctxOf(a, 'notification template removed'), async (c) => {
      const r = (await c.query('DELETE FROM notification_templates WHERE tenant_id=$1 AND id=$2 RETURNING event_key, name, title', [a.tenantId, id])).rows[0];
      if (!r) throw notFound('template');
      await this.audit.record(c, a, 'notification_template.delete', 'notification_templates', id, r, null);
    });
  }

  /** Who a message would reach: active members only, never the sender. */
  private async resolve(c: PoolClient, a: RequestAuth, raw: unknown): Promise<{ users: string[]; label: string; audience: Audience }> {
    const au = audienceSchema.parse(raw) as Audience;
    const listed = a.branchScope.mode === 'listed' ? [...a.branchScope.branchIds] : null;
    const member = `JOIN tenant_memberships m ON m.tenant_id=e.tenant_id AND m.user_id=e.user_id AND m.status='active'`;
    const working = `e.employment_status NOT IN ('archived','exited')`;
    let users: string[]; let label: string;
    if (au.type === 'role') {
      if (listed) throw forbidden('You can send to your branches or to one person');
      if (!(ROLE_KEYS as readonly string[]).includes(au.id)) throw invalid('audience.id', 'unknown role');
      label = `Everyone with the role ${ROLES[au.id as RoleKey].name}`;
      users = (await c.query<{ user_id: string }>(
        `SELECT DISTINCT m.user_id FROM tenant_memberships m JOIN membership_roles mr ON mr.tenant_id=m.tenant_id AND mr.user_id=m.user_id JOIN roles r ON r.tenant_id=mr.tenant_id AND r.id=mr.role_id
          WHERE m.tenant_id=$1 AND m.status='active' AND r.role_key=$2`, [a.tenantId, au.id])).rows.map((r) => r.user_id);
    } else {
      if (!UUID.test(au.id)) throw invalid('audience.id', 'expected an id');
      if (au.type === 'user') {
        const r = (await c.query<{ name: string; branch_id: string | null }>(
          `SELECT COALESCE(NULLIF(trim(e.first_name || ' ' || COALESCE(e.last_name,'')), ''), u.display_name) AS name, e.branch_id FROM tenant_memberships m JOIN users u ON u.id=m.user_id
             LEFT JOIN employees e ON e.tenant_id=m.tenant_id AND e.user_id=m.user_id WHERE m.tenant_id=$1 AND m.user_id=$2 AND m.status='active'`, [a.tenantId, au.id])).rows[0];
        if (!r || (listed && (!r.branch_id || !listed.includes(r.branch_id)))) throw invalid('audience.id', 'that person is not an active member you can reach');
        label = r.name; users = [au.id];
      } else if (au.type === 'branch') {
        if (listed && !listed.includes(au.id)) throw notFound('branch');
        const b = (await c.query<{ name: string }>('SELECT name FROM branches WHERE tenant_id=$1 AND id=$2', [a.tenantId, au.id])).rows[0];
        if (!b) throw notFound('branch');
        label = `Branch: ${b.name}`;
        users = (await c.query<{ user_id: string }>(`SELECT DISTINCT e.user_id FROM employees e ${member} WHERE e.tenant_id=$1 AND e.branch_id=$2 AND ${working}`, [a.tenantId, au.id])).rows.map((r) => r.user_id);
      } else {
        const d = (await c.query<{ name: string }>('SELECT name FROM departments WHERE tenant_id=$1 AND id=$2', [a.tenantId, au.id])).rows[0];
        if (!d) throw notFound('department');
        label = `Team: ${d.name}`;
        users = (await c.query<{ user_id: string }>(
          `SELECT DISTINCT e.user_id FROM employees e ${member} WHERE e.tenant_id=$1 AND e.department_id=$2 AND ${working} AND ($3::uuid[] IS NULL OR e.branch_id = ANY($3::uuid[]))`, [a.tenantId, au.id, listed])).rows.map((r) => r.user_id);
      }
    }
    return { users: users.filter((u) => u !== a.userId || au.type === 'user'), label, audience: au };
  }
  async preview(a: RequestAuth, body: unknown): Promise<AudiencePreview> {
    return this.db.run(ctxOf(a), async (c) => { const r = await this.resolve(c, a, (body as { audience?: unknown } | null)?.audience); return { recipients: r.users.length, label: r.label }; });
  }
  /** Sends one in-app message. Each person gets it once; people who switched announcements off do not get it. */
  async send(a: RequestAuth, body: unknown): Promise<BroadcastView> {
    const b = sendNotification.parse(body);
    return this.db.run(ctxOf(a, 'notification sent'), async (c) => {
      const to = await this.resolve(c, a, b.audience);
      if (to.users.length === 0) throw new ApiError('invalid_state', 409, `Nobody would receive this: ${to.label} has no active sign-ins.`);
      if (to.users.length > MAX_RECIPIENTS) throw new ApiError('invalid_state', 409, `This would reach ${to.users.length} people. One message can reach at most ${MAX_RECIPIENTS}; send to smaller groups.`);
      const r = (await c.query(
        `INSERT INTO notification_broadcasts (tenant_id, sent_by, title, body, audience, recipient_count) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`,
        [a.tenantId, a.userId, b.title, b.body ?? null, JSON.stringify({ ...to.audience, label: to.label }), to.users.length])).rows[0]!;
      await notify(c, { tenantId: a.tenantId, userIds: to.users, eventKey: 'announcement', title: b.title, body: b.body, data: { broadcastId: r.id }, dedupeKey: `broadcast:${r.id}` });
      await this.audit.record(c, a, 'notification.send', 'notification_broadcasts', r.id as string, null, { title: b.title, audience: to.audience, recipients: to.users.length });
      return { id: r.id as string, title: b.title, body: b.body ?? null, audienceLabel: to.label, recipientCount: to.users.length, sentBy: 'You', createdAt: (r.created_at as Date).toISOString() };
    });
  }
  async sent(a: RequestAuth): Promise<BroadcastView[]> {
    return this.db.run(ctxOf(a), async (c) => (await c.query(
      `SELECT b.id, b.title, b.body, b.audience, b.recipient_count, b.created_at, u.display_name AS sender FROM notification_broadcasts b JOIN users u ON u.id=b.sent_by
        WHERE b.tenant_id=$1 ORDER BY b.created_at DESC LIMIT 100`, [a.tenantId])).rows.map((r) => ({
      id: r.id as string, title: r.title as string, body: (r.body as string | null) ?? null, audienceLabel: String((r.audience as { label?: string }).label ?? ''), recipientCount: r.recipient_count as number,
      sentBy: r.sender as string, createdAt: (r.created_at as Date).toISOString(),
    })));
  }
}
