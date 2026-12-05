import type { PoolClient } from 'pg';
import { notify } from '../common/notify';
import type { Period } from '@convoy/contracts';
import { periodRange } from './recruiter.service';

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
       FROM recruiter_incentive_policy p JOIN tenants t ON t.id=p.tenant_id WHERE p.tenant_id=$1 AND p.status='active'`, [o.tenantId])).rows[0];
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

/**
 * The company's bonus and reward rules at the moment a candidate joins: for every live rule, if the recruiter has now
 * reached the rule's number of closures in the period the joining date falls in, one entry is recorded for that
 * period. It is eligible at once and waits for a person to approve it. The database keeps it to one per person, rule
 * and period.
 */
export async function recordRuleRewards(c: PoolClient, o: { tenantId: string; actorUserId: string; candidateId: string; joinedOn: string }): Promise<string[]> {
  const k = (await c.query<{ recruiter_user_id: string | null }>('SELECT recruiter_user_id FROM candidates WHERE tenant_id=$1 AND id=$2', [o.tenantId, o.candidateId])).rows[0];
  if (!k?.recruiter_user_id) return [];
  if (!(await c.query(`SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'`, [o.tenantId, k.recruiter_user_id])).rows[0]) return [];
  const rules = (await c.query<{ id: string; name: string; kind: string; period: Period; threshold: number; amount: string }>(
    `SELECT id, name, kind, period, threshold, amount::text AS amount FROM recruiter_reward_rules WHERE tenant_id=$1 AND status='active' AND effective_from <= $2::date ORDER BY created_at LIMIT 50`,
    [o.tenantId, o.joinedOn])).rows;
  if (rules.length === 0) return [];
  const fy = (await c.query<{ fy: number }>('SELECT fiscal_year_start_month AS fy FROM tenants WHERE id=$1', [o.tenantId])).rows[0]!.fy;
  const made: string[] = [];
  for (const r of rules) {
    const { from, to } = periodRange(o.joinedOn, r.period, fy);
    const n = (await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM (
         SELECT (max(h.changed_at) AT TIME ZONE (SELECT timezone FROM tenants WHERE id=$1))::date AS d
           FROM candidates k JOIN candidate_stage_history h ON h.tenant_id=k.tenant_id AND h.candidate_id=k.id AND h.to_stage='joined'
          WHERE k.tenant_id=$1 AND k.recruiter_user_id=$2 AND k.current_stage='joined' GROUP BY k.id) x WHERE d BETWEEN $3::date AND $4::date`,
      [o.tenantId, k.recruiter_user_id, from, to])).rows[0]!.n;
    if (n < r.threshold) continue;
    const e = (await c.query<{ id: string }>(
      `INSERT INTO recruiter_earnings (tenant_id, user_id, kind, amount, earned_on, title, note, created_by, eligible_on, status, source, rule_id, period_start)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$5,'pending','rule',$9,$10)
       ON CONFLICT (tenant_id, user_id, rule_id, period_start) WHERE rule_id IS NOT NULL AND status <> 'void' DO NOTHING RETURNING id`,
      [o.tenantId, k.recruiter_user_id, r.kind, r.amount, o.joinedOn, `${r.name} (${from} to ${to})`.slice(0, 150),
        `Recorded by the company's rule: ${r.threshold} closure${r.threshold === 1 ? '' : 's'} reached in the period.`, o.actorUserId, r.id, from])).rows[0];
    if (!e) continue;
    made.push(e.id);
    await notify(c, { tenantId: o.tenantId, userIds: [k.recruiter_user_id], eventKey: 'recruiter.earning_recorded', title: `New ${r.kind}: ${r.name}`,
      body: `₹${r.amount}, waiting for approval`, data: { earningId: e.id }, dedupeKey: `earning:${e.id}` });
  }
  return made;
}

