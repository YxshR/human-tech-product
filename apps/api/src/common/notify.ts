import type { PoolClient } from 'pg';
import { PostgresJobProducer } from '@convoy/jobs';

const producer = new PostgresJobProducer();

export interface NotifyInput {
  tenantId: string;
  /** Users to tell. Duplicates and missing ids are ignored. */
  userIds: Array<string | null | undefined>;
  /** Stable key such as "leave.approved"; users can switch event keys off in their preferences. */
  eventKey: string;
  title: string;
  body?: string;
  data?: Record<string, unknown>;
  /** Same key => the user is told once (e.g. `leave-decision:${requestId}`). */
  dedupeKey?: string;
}

/** In-app notification inside the caller's transaction, so it exists exactly when the business change committed. */
export async function notify(c: PoolClient, n: NotifyInput): Promise<void> {
  const users = [...new Set(n.userIds.filter((u): u is string => !!u))];
  if (users.length === 0) return;
  // The company may have put this kind of notification in its own words: {title} and {details} stand for ours.
  const own = (await c.query<{ title: string; body: string | null; email: boolean }>('SELECT title, body, email FROM notification_templates WHERE tenant_id=$1 AND event_key=$2 AND active', [n.tenantId, n.eventKey])).rows[0];
  const fill = (t: string) => t.replace(/\{title\}/g, n.title).replace(/\{details\}/g, n.body ?? '').replace(/\s+/g, ' ').trim();
  const title = own ? fill(own.title).slice(0, 300) || n.title : n.title;
  const body = own?.body ? fill(own.body) || null : n.body ?? null;
  for (const u of users) {
    const made = (await c.query<{ id: string }>(
      `INSERT INTO notifications (tenant_id, recipient_user_id, event_key, title, body, data, dedupe_key)
       SELECT $1,$2,$3,$4,$5,$6,$7
        WHERE COALESCE((SELECT in_app_enabled FROM notification_preferences WHERE tenant_id=$1 AND user_id=$2 AND event_key=$3), true)
       ON CONFLICT (tenant_id, dedupe_key) DO NOTHING RETURNING id`,
      [n.tenantId, u, n.eventKey, title, body, JSON.stringify(n.data ?? {}), n.dedupeKey ? `${n.dedupeKey}:${u}` : null])).rows[0];
    // The company asked for this kind of notification by e-mail too: the worker sends it once the change has committed.
    if (made && own?.email) {
      await producer.enqueue(c, { tenantId: n.tenantId, type: 'notification.email', aggregateType: 'notifications', aggregateId: made.id, idempotencyKey: `notification-email:${made.id}`, payload: {} });
    }
  }
}
