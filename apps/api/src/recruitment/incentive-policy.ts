import type { PoolClient } from 'pg';
import { notify } from '../common/notify';

/** `days` after a YYYY-MM-DD date. */
const plusDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The company's incentive policy at the moment a candidate joins: if it is switched on and covers this kind of
 * closure, a pending incentive is recorded for the candidate's recruiter, eligible after the company's eligibility
 * period. One live incentive per placement is enforced by the database, so running this twice records it once.
 * Nothing is approved or paid here: a person still approves the entry once it is eligible.
 */
export async function recordPolicyIncentive(c: PoolClient, o: { tenantId: string; actorUserId: string; candidateId: string; joinedOn: string; inHouse: boolean }): Promise<string | null> {
  const p = (await c.query<{ amount: string; applies_to: string; effective_from: string; effective_to: string | null; days: number }>(
    `SELECT p.amount::text AS amount, p.applies_to, to_char(p.effective_from,'YYYY-MM-DD') AS effective_from, to_char(p.effective_to,'YYYY-MM-DD') AS effective_to, t.incentive_eligibility_days AS days
       FROM recruiter_incentive_policy p JOIN tenants t ON t.id=p.tenant_id WHERE p.tenant_id=$1 AND p.enabled`, [o.tenantId])).rows[0];
  if (!p || o.joinedOn < p.effective_from || (p.effective_to && o.joinedOn > p.effective_to)) return null;
  if (p.applies_to !== 'both' && (p.applies_to === 'in_house') !== o.inHouse) return null;
  const k = (await c.query<{ recruiter_user_id: string | null; name: string }>(
    `SELECT k.recruiter_user_id, trim(k.first_name || ' ' || COALESCE(k.last_name,'')) AS name FROM candidates k WHERE k.tenant_id=$1 AND k.id=$2`, [o.tenantId, o.candidateId])).rows[0];
  // No recruiter, or one who has left the company: there is nobody to credit, so a person records it by hand if it is due.
  if (!k?.recruiter_user_id) return null;
  if (!(await c.query(`SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'`, [o.tenantId, k.recruiter_user_id])).rows[0]) return null;
  const eligibleOn = plusDays(o.joinedOn, p.days);
  const r = (await c.query<{ id: string }>(
    `INSERT INTO recruiter_earnings (tenant_id, user_id, kind, amount, earned_on, title, note, created_by, candidate_id, eligible_on, status, source)
     VALUES ($1,$2,'incentive',$3,$4,$5,$6,$7,$8,$9,'pending','policy')
     ON CONFLICT (tenant_id, candidate_id, kind) WHERE candidate_id IS NOT NULL AND status <> 'void' DO NOTHING RETURNING id`,
    [o.tenantId, k.recruiter_user_id, p.amount, o.joinedOn, `Closure incentive: ${k.name}`.slice(0, 150), `Recorded by the company's incentive policy. Eligible ${p.days} days after joining.`,
      o.actorUserId, o.candidateId, eligibleOn])).rows[0];
  if (!r) return null;
  await notify(c, { tenantId: o.tenantId, userIds: [k.recruiter_user_id], eventKey: 'recruiter.earning_recorded', title: `New incentive: ${k.name}`,
    body: `₹${p.amount}, pending until ${eligibleOn}`, data: { earningId: r.id }, dedupeKey: `earning:${r.id}` });
  return r.id;
}
