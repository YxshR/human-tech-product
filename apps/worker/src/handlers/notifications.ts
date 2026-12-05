import { PermanentJobError } from '@convoy/jobs';
import type { Mailer } from '../mailer';
import { escapeHtml } from '../mailer';
import type { Register } from './types';

const mailOf = (webBaseUrl: string, tenantName: string, title: string, body: string | null) => {
  const link = `${webBaseUrl.replace(/\/$/, '')}/notifications`;
  return {
    subject: `${title} · ${tenantName}`.slice(0, 200),
    text: `${title}\n\n${body ?? ''}\n\nOpen Convoy: ${link}\n\nYou can switch these e-mails off under Notifications in Convoy.`,
    html: `<p><strong>${escapeHtml(title)}</strong></p>${body ? `<p>${escapeHtml(body).replace(/\n/g, '<br>')}</p>` : ''}<p><a href="${escapeHtml(link)}">Open Convoy</a></p><p style="color:#666">You can switch these e-mails off under Notifications in Convoy.</p>`,
  };
};

/**
 * Notification delivery outside the request. Every e-mail has one delivery row keyed by what it is for and who it
 * goes to, so a job that runs twice sends each person one e-mail. A person who switched the e-mail off, or who is no
 * longer an active member, is skipped.
 */
export const registerNotifications: Register = (runner, deps) => runner
  // One automatic notification, by e-mail, because the company asked for that kind by e-mail too.
  .register('notification.email', async (job, ctx) => {
    const key = `notification:${job.aggregateId}`;
    const n = await ctx.tx(async (c) => {
      const r = (await c.query<{ title: string; body: string | null; email: string | null; tenant_name: string; wanted: boolean; active: boolean }>(
        `SELECT n.title, n.body, u.email_normalized AS email, t.display_name AS tenant_name,
                COALESCE((SELECT email_enabled FROM notification_preferences p WHERE p.tenant_id=n.tenant_id AND p.user_id=n.recipient_user_id AND p.event_key=n.event_key), true) AS wanted,
                EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.tenant_id=n.tenant_id AND m.user_id=n.recipient_user_id AND m.status='active') AS active
           FROM notifications n JOIN users u ON u.id=n.recipient_user_id JOIN tenants t ON t.id=n.tenant_id WHERE n.tenant_id=$1 AND n.id=$2`, [job.tenantId, job.aggregateId])).rows[0];
      if (!r) throw new PermanentJobError('notification_missing', 'the notification no longer exists');
      if (!r.email || !r.wanted || !r.active) return null;
      await c.query(
        `INSERT INTO notification_deliveries (tenant_id, notification_id, channel, recipient, template_key, idempotency_key) VALUES ($1,$2,'email',$3,'notification',$4)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`, [job.tenantId, job.aggregateId, r.email, key]);
      const d = (await c.query<{ status: string }>('SELECT status FROM notification_deliveries WHERE tenant_id=$1 AND idempotency_key=$2', [job.tenantId, key])).rows[0]!;
      return d.status === 'pending' ? r : null;
    });
    if (!n) return;
    await deliver(deps.mailer, ctx, job.tenantId, key, n.email!, mailOf(deps.webBaseUrl, n.tenant_name, n.title, n.body));
  })
  // A message an administrator wrote: in the app (if it was set for later) and by e-mail (if they asked for that).
  .register('notification.broadcast', async (job, ctx) => {
    const b = await ctx.tx(async (c) => {
      const r = (await c.query<{ title: string; body: string | null; email: boolean; cancelled_at: Date | null; recipient_user_ids: string[]; tenant_name: string }>(
        `SELECT b.title, b.body, b.email, b.cancelled_at, b.recipient_user_ids, t.display_name AS tenant_name FROM notification_broadcasts b JOIN tenants t ON t.id=b.tenant_id
          WHERE b.tenant_id=$1 AND b.id=$2`, [job.tenantId, job.aggregateId])).rows[0];
      if (!r) throw new PermanentJobError('broadcast_missing', 'the message no longer exists');
      if (r.cancelled_at) return null;
      // In the app: the same dedupe key the immediate send uses, so a message sent at once is not repeated here.
      await c.query(
        `INSERT INTO notifications (tenant_id, recipient_user_id, event_key, title, body, data, dedupe_key)
         SELECT $1, m.user_id, 'announcement', $3, $4, jsonb_build_object('broadcastId', $2::uuid), 'broadcast:' || $2 || ':' || m.user_id
           FROM tenant_memberships m WHERE m.tenant_id=$1 AND m.status='active' AND m.user_id = ANY($5::uuid[])
            AND COALESCE((SELECT in_app_enabled FROM notification_preferences p WHERE p.tenant_id=m.tenant_id AND p.user_id=m.user_id AND p.event_key='announcement'), true)
         ON CONFLICT (tenant_id, dedupe_key) DO NOTHING`, [job.tenantId, job.aggregateId, r.title, r.body, r.recipient_user_ids]);
      if (!r.email) return null;
      const to = (await c.query<{ user_id: string; email: string }>(
        `SELECT m.user_id, u.email_normalized AS email FROM tenant_memberships m JOIN users u ON u.id=m.user_id
          WHERE m.tenant_id=$1 AND m.status='active' AND m.user_id = ANY($2::uuid[]) AND u.email_normalized IS NOT NULL
            AND COALESCE((SELECT email_enabled FROM notification_preferences p WHERE p.tenant_id=m.tenant_id AND p.user_id=m.user_id AND p.event_key='announcement'), true)`,
        [job.tenantId, r.recipient_user_ids])).rows;
      const pending: Array<{ key: string; email: string }> = [];
      for (const p of to) {
        const key = `broadcast:${job.aggregateId}:${p.user_id}`;
        await c.query(
          `INSERT INTO notification_deliveries (tenant_id, channel, recipient, template_key, idempotency_key) VALUES ($1,'email',$2,'announcement',$3)
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`, [job.tenantId, p.email, key]);
        const d = (await c.query<{ status: string }>('SELECT status FROM notification_deliveries WHERE tenant_id=$1 AND idempotency_key=$2', [job.tenantId, key])).rows[0]!;
        if (d.status === 'pending') pending.push({ key, email: p.email });
      }
      return { mail: mailOf(deps.webBaseUrl, r.tenant_name, r.title, r.body), pending };
    }, { reason: 'notification delivery' });
    if (!b) return;
    let failed = 0;
    for (const p of b.pending) {
      try { await deliver(deps.mailer, ctx, job.tenantId, p.key, p.email, b.mail); } catch { failed++; }
    }
    ctx.log('broadcast e-mails', { sent: b.pending.length - failed, failed });
    // Failing the job retries it; the people already sent to are skipped by their delivery rows.
    if (failed > 0) throw new Error(`${failed} e-mail(s) could not be sent`);
  });

async function deliver(mailer: Mailer, ctx: Parameters<Parameters<Parameters<Register>[0]['register']>[1]>[1], tenantId: string, key: string, to: string, mail: { subject: string; text: string; html: string }): Promise<void> {
  let messageId: string;
  try {
    ({ messageId } = await mailer.send({ to, ...mail }));
  } catch (e) {
    await ctx.tx((c) => c.query(`UPDATE notification_deliveries SET attempts=attempts+1, last_error_code='smtp_error' WHERE tenant_id=$1 AND idempotency_key=$2`, [tenantId, key]));
    throw e;
  }
  await ctx.tx((c) => c.query(`UPDATE notification_deliveries SET status='sent', sent_at=now(), attempts=attempts+1, provider_message_id=$3, last_error_code=NULL WHERE tenant_id=$1 AND idempotency_key=$2`, [tenantId, key, messageId]));
}
