import { afterAll, describe, expect, it } from 'vitest';
import { seedSystemRoles, withContext } from '../src';
import { closePools, makeTenant, pools } from './helpers';

afterAll(closePools);

describe('seeding built-in roles', () => {
  it('leaves a company’s own role alone when its key matches a built-in one', async () => {
    const t = await makeTenant('seed');
    // As if the company had made its own "auditor" role before a release added a built-in one with that key.
    await withContext(pools.owner, { tenantId: t.tenantId }, async (c) => {
      const r = (await c.query<{ id: string }>(`UPDATE roles SET is_system_role=false, name='Our auditors' WHERE tenant_id=$1 AND role_key='auditor' RETURNING id`, [t.tenantId])).rows[0]!;
      await c.query('DELETE FROM role_permissions WHERE tenant_id=$1 AND role_id=$2', [t.tenantId, r.id]);
      await c.query(`INSERT INTO role_permissions (tenant_id, role_id, permission_key) VALUES ($1,$2,'employee.read')`, [t.tenantId, r.id]);
    });
    await seedSystemRoles(pools.owner, t.tenantId);
    const after = await withContext(pools.owner, { tenantId: t.tenantId }, async (c) => ({
      role: (await c.query(`SELECT name, is_system_role FROM roles WHERE tenant_id=$1 AND role_key='auditor'`, [t.tenantId])).rows[0],
      perms: (await c.query(`SELECT rp.permission_key FROM role_permissions rp JOIN roles r ON r.id=rp.role_id WHERE r.tenant_id=$1 AND r.role_key='auditor'`, [t.tenantId])).rows.map((x) => x.permission_key),
      admin: (await c.query(`SELECT count(*)::int n FROM roles WHERE tenant_id=$1 AND role_key='company_admin' AND is_system_role`, [t.tenantId])).rows[0].n,
    }));
    expect(after.role).toEqual({ name: 'Our auditors', is_system_role: false });
    expect(after.perms).toEqual(['employee.read']);
    expect(after.admin).toBe(1);   // the other built-in roles are still seeded
  });
});
