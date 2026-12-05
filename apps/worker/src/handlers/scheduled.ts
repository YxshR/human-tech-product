import { PermanentJobError } from '@convoy/jobs';
import { z } from 'zod';
import type { Register } from './types';

const accrue = z.object({ asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const expire = z.object({ year: z.number().int().min(2000).max(2100) });

/** Leave automation. The SQL functions are idempotent per employee/type/period, so re-running a job never double-grants. */
export const registerScheduled: Register = (runner) => runner
  .register('leave.accrue', async (job, ctx) => {
    const p = accrue.safeParse(job.payload);
    if (!p.success) throw new PermanentJobError('invalid_payload', 'asOf must be YYYY-MM-DD');
    const n = await ctx.tx(async (c) => (await c.query<{ n: number }>('SELECT app.accrue_leave($1::date) AS n', [p.data.asOf])).rows[0]!.n, { reason: 'scheduled leave accrual' });
    ctx.log('leave accrued', { asOf: p.data.asOf, granted: n });
  })
  .register('leave.expire', async (job, ctx) => {
    const p = expire.safeParse(job.payload);
    if (!p.success) throw new PermanentJobError('invalid_payload', 'year is invalid');
    const n = await ctx.tx(async (c) => (await c.query<{ n: number }>('SELECT app.expire_leave($1) AS n', [p.data.year])).rows[0]!.n, { reason: 'year-end leave lapse' });
    ctx.log('leave expired', { year: p.data.year, lapsed: n });
  })
  // An incentive is "eligible" from its date by itself (the status is worked out from the date); this only tells
  // people. The dedupe key holds the entry and the person, so a retry or a second run tells nobody twice.
  .register('recruiter.incentives_eligible', async (job, ctx) => {
    const p = accrue.safeParse(job.payload);
    if (!p.success) throw new PermanentJobError('invalid_payload', 'asOf must be YYYY-MM-DD');
    const told = await ctx.tx(async (c) => {
      const tell = (who: string, title: string, body: string) => `
        INSERT INTO notifications (tenant_id, recipient_user_id, event_key, title, body, data, dedupe_key)
        SELECT e.tenant_id, ${who}, 'recruiter.earning_eligible',
               COALESCE(NULLIF(trim(replace(replace(tp.title, '{title}', ${title}), '{details}', ${body})), ''), ${title}),
               CASE WHEN tp.body IS NULL THEN ${body} ELSE COALESCE(NULLIF(trim(replace(replace(tp.body, '{title}', ${title}), '{details}', ${body})), ''), ${body}) END,
               jsonb_build_object('earningId', e.id), 'earning-eligible:' || e.id || ':' || ${who}
          FROM recruiter_earnings e
          LEFT JOIN notification_templates tp ON tp.tenant_id=e.tenant_id AND tp.event_key='recruiter.earning_eligible' AND tp.active`;
      // First the people who did not stay: an in-house hire who has exited, or a placement marked as having left,
      // before the eligibility date. Their pending incentive is cancelled and the recruiter is told once.
      await c.query(
        `WITH v AS (
           UPDATE recruiter_earnings e SET status='void', void_reason='The person left before completing the eligibility period'
             FROM candidates k LEFT JOIN employees emp ON emp.tenant_id=k.tenant_id AND emp.id=k.converted_employee_id
            WHERE e.tenant_id=$1 AND k.tenant_id=e.tenant_id AND k.id=e.candidate_id AND e.status='pending' AND e.kind='incentive' AND e.eligible_on IS NOT NULL
              AND (k.left_on < e.eligible_on OR (emp.employment_status IN ('exited','archived') AND COALESCE(emp.last_working_date, emp.exited_at) < e.eligible_on))
           RETURNING e.id, e.tenant_id, e.user_id, e.title)
         INSERT INTO notifications (tenant_id, recipient_user_id, event_key, title, body, data, dedupe_key)
         SELECT v.tenant_id, v.user_id, 'recruiter.earning_recorded', 'Not eligible: ' || v.title,
                'The person left before completing the eligibility period, so this incentive was cancelled.', jsonb_build_object('earningId', v.id), 'earning-void:' || v.id || ':' || v.user_id
           FROM v ON CONFLICT (tenant_id, dedupe_key) DO NOTHING`, [job.tenantId]);
      const due = `e.tenant_id=$1 AND e.status='pending' AND e.eligible_on <= $2::date AND e.eligible_on > $2::date - 14`;
      const prefs = (who: string) => `COALESCE((SELECT in_app_enabled FROM notification_preferences np WHERE np.tenant_id=e.tenant_id AND np.user_id=${who} AND np.event_key='recruiter.earning_eligible'), true)`;
      const mine = await c.query(
        `${tell('e.user_id', `'Eligible: ' || e.title`, `'Your ' || e.kind || ' has reached its eligibility date and is waiting for approval.'`)}
          WHERE ${due} AND ${prefs('e.user_id')} ON CONFLICT (tenant_id, dedupe_key) DO NOTHING`, [job.tenantId, p.data.asOf]);
      const approvers = await c.query(
        `${tell('m.user_id', `'To approve: ' || e.title`, `'This ' || e.kind || ' has reached its eligibility date. Approve it under Workspace, Earnings.'`)}
          JOIN tenant_memberships m ON m.tenant_id=e.tenant_id AND m.status='active' AND m.user_id <> e.user_id
           AND EXISTS (SELECT 1 FROM membership_roles mr JOIN role_permissions rp ON rp.tenant_id=mr.tenant_id AND rp.role_id=mr.role_id AND rp.permission_key='recruiter.manage_performance'
                        WHERE mr.tenant_id=m.tenant_id AND mr.user_id=m.user_id)
          WHERE ${due} AND ${prefs('m.user_id')} ON CONFLICT (tenant_id, dedupe_key) DO NOTHING`, [job.tenantId, p.data.asOf]);
      return (mine.rowCount ?? 0) + (approvers.rowCount ?? 0);
    }, { reason: 'incentive eligibility notices' });
    ctx.log('incentive eligibility notices', { asOf: p.data.asOf, told });
  });
