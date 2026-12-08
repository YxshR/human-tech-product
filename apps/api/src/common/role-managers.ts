import type { PoolClient } from 'pg';
import { ApiError } from './errors';

/**
 * Never leave a company without anyone who can manage roles. Call it after the change, in the same transaction.
 * Two admins removing each other at the same moment must not both succeed: the advisory lock makes whoever counts
 * second wait for the first to commit, and then see its change.
 */
export async function assertManagerRemains(c: PoolClient, tenantId: string, message = 'This change would leave the company with nobody who can manage roles'): Promise<void> {
  await c.query(`SELECT pg_advisory_xact_lock(hashtext('role-managers:' || $1::text))`, [tenantId]);
  const n = (await c.query<{ n: number }>(
    `SELECT count(DISTINCT m.user_id)::int n FROM tenant_memberships m
       JOIN membership_roles mr ON mr.tenant_id=m.tenant_id AND mr.user_id=m.user_id
       JOIN role_permissions rp ON rp.tenant_id=mr.tenant_id AND rp.role_id=mr.role_id AND rp.permission_key='role.manage'
      WHERE m.tenant_id=$1 AND m.status='active'`, [tenantId])).rows[0]!.n;
  if (n < 1) throw new ApiError('conflict', 409, message);
}
