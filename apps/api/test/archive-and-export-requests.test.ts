import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { World, Tenant, createWorld } from './fixtures';

/**
 * Delete means archive (hidden from everyone but the people who manage the archive), only they can erase for good, and
 * people who may only ask for an export wait for someone above them in the reporting line.
 */
let w: World;
let T: Tenant;
let U: Tenant;
type M = 'get' | 'post' | 'patch' | 'put' | 'delete';
const call = async (m: M, sub: string, t: Tenant, path: string, body?: object) =>
  w.h
    .http()[m](path)
    .set(await w.as(sub, t, { mfa: true }))
    .send(body);
let seq = 0;
const cand = (sub = 'ae-rec', o: object = {}) =>
  call('post', sub, T, '/candidates', {
    firstName: 'Arch',
    lastName: `N${++seq}`,
    email: `arch${seq}@example.com`,
    ...o,
  });
const ids: Record<string, string> = {};

beforeAll(async () => {
  w = await createWorld();
  T = await w.tenant('ae-a', 'aea-root');
  U = await w.tenant('ae-b', 'aeb-root');
  await w.member(T, 'aea-root-boot', 'ae-ca', ['company_admin']);
  await w.member(T, 'aea-root-boot', 'ae-rec', ['recruiter']);
  const role = await call('post', 'ae-ca', T, '/access/roles', {
    key: 'export_boss',
    name: 'Export boss',
    permissions: ['profile.read_own', 'candidate.read', 'candidate.export_approve'],
  });
  expect(role.status).toBe(201);
  for (const [sub, roles] of [
    ['ae-mgr', ['export_boss']],
    ['ae-peer', ['export_boss']],
    ['ae-hr', ['hr_admin']],
    ['ae-hr2', ['hr_admin']],
  ] as const)
    await w.member(T, 'aea-root-boot', sub, [...roles]);
  ids.mgrEmp = await w.employee(T, 'aea-root-boot', 'ae-mgr', { name: 'Manager Mina' });
  await w.employee(T, 'aea-root-boot', 'ae-peer', { name: 'Peer Pat' });
  await w.employee(T, 'aea-root-boot', 'ae-hr', { name: 'Hari HR', manager: ids.mgrEmp });
  await w.employee(T, 'aea-root-boot', 'ae-hr2', { name: 'Hema HR' }); // no manager
  await w.member(U, 'aeb-root-boot', 'ae-urec', ['recruiter']);
});
afterAll(() => w.close());

describe('delete = archive', () => {
  it('lets a person with candidate.archive delete, and the candidate then disappears for them', async () => {
    const c = await cand();
    expect(c.status).toBe(201);
    ids.a = c.body.data.id;
    expect((await call('post', 'ae-rec', T, `/candidates/${ids.a}/archive`)).status).toBe(200);
    expect((await call('get', 'ae-rec', T, `/candidates/${ids.a}`)).status).toBe(404);
    const list = (await call('get', 'ae-rec', T, '/candidates?limit=100')).body.data as Array<{
      id: string;
    }>;
    expect(list.some((x) => x.id === ids.a)).toBe(false);
  });
  it('keeps the archive closed to everyone without candidate.purge', async () => {
    expect((await call('get', 'ae-rec', T, '/candidates?archived=true')).status).toBe(403);
    expect((await call('get', 'ae-hr', T, '/candidates?archived=true')).status).toBe(403);
    expect((await call('post', 'ae-rec', T, `/candidates/${ids.a}/restore`)).status).toBe(403);
    expect((await call('post', 'ae-rec', T, `/candidates/${ids.a}/erase`)).status).toBe(403);
    expect(
      (await call('post', 'ae-rec', T, '/candidates/erase-archive', { confirm: true })).status,
    ).toBe(403);
  });
  it('does not let HR delete: the admin decides who may', async () => {
    const c = await cand();
    const id = c.body.data.id as string;
    expect((await call('post', 'ae-hr', T, `/candidates/${id}/archive`)).status).toBe(403);
    expect((await call('post', 'ae-ca', T, `/candidates/${id}/archive`)).status).toBe(200);
  });
  it('shows the admin the archive, and the admin can restore', async () => {
    const list = (await call('get', 'ae-ca', T, '/candidates?archived=true&limit=100')).body
      .data as Array<{ id: string; archived: boolean }>;
    expect(list.some((x) => x.id === ids.a && x.archived)).toBe(true);
    expect((await call('get', 'ae-ca', T, `/candidates/${ids.a}`)).status).toBe(200);
    const back = await call('post', 'ae-ca', T, `/candidates/${ids.a}/restore`);
    expect(back.status).toBe(200);
    expect(back.body.data.archived).toBe(false);
    expect((await call('get', 'ae-rec', T, `/candidates/${ids.a}`)).status).toBe(200);
  });
  it('erases an archived candidate for good, and only an archived one', async () => {
    expect((await call('post', 'ae-ca', T, `/candidates/${ids.a}/erase`)).status).toBe(409); // active candidates cannot be erased
    await call('post', 'ae-rec', T, `/candidates/${ids.a}/archive`);
    // it has a stage history row: erasing must still work, and leave nothing behind
    expect(
      (await call('get', 'ae-ca', T, `/candidates/${ids.a}/history`)).body.data.length,
    ).toBeGreaterThan(0);
    const gone = await call('post', 'ae-ca', T, `/candidates/${ids.a}/erase`);
    expect(gone.status).toBe(200);
    expect(gone.body.data).toEqual({ erased: 1 });
    expect((await call('get', 'ae-ca', T, `/candidates/${ids.a}`)).status).toBe(404);
    const archived = (await call('get', 'ae-ca', T, '/candidates?archived=true&limit=100')).body
      .data as Array<{ id: string }>;
    expect(archived.some((x) => x.id === ids.a)).toBe(false);
  });
  it('deletes the whole archive only when told to confirm, and never reaches into another company', async () => {
    const one = (await cand()).body.data.id as string;
    const two = (await cand()).body.data.id as string;
    await call('post', 'ae-rec', T, `/candidates/${one}/archive`);
    await call('post', 'ae-rec', T, `/candidates/${two}/archive`);
    expect((await call('post', 'ae-ca', T, '/candidates/erase-archive', {})).status).toBe(422);
    const ur = (
      await call('post', 'ae-urec', U, '/candidates', {
        firstName: 'Other',
        email: 'other@example.com',
      })
    ).body.data.id as string;
    await call('post', 'ae-urec', U, `/candidates/${ur}/archive`);
    const r = await call('post', 'ae-ca', T, '/candidates/erase-archive', { confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.data.erased).toBeGreaterThanOrEqual(2);
    expect(r.body.data.kept).toBe(0);
    expect(
      (await call('get', 'ae-ca', T, '/candidates?archived=true&limit=100')).body.data,
    ).toEqual([]);
    expect((await call('post', 'ae-ca', T, `/candidates/${ur}/erase`)).status).toBe(404); // another company's candidate does not exist here
  });
});

describe('export requests', () => {
  it('give HR no direct export but a way to ask', async () => {
    const cat = (await call('get', 'ae-hr', T, '/reports')).body.data as Array<{
      key: string;
      canExport: boolean;
      canRequestExport: boolean;
    }>;
    expect(cat.find((r) => r.key === 'candidates')).toMatchObject({
      canExport: false,
      canRequestExport: true,
    });
    expect((await call('get', 'ae-hr', T, '/reports/candidates?format=csv')).status).toBe(403);
    expect((await call('post', 'ae-hr', T, '/exports', { reportKey: 'candidates' })).status).toBe(
      403,
    );
    const rec = (await call('get', 'ae-rec', T, '/reports')).body.data as Array<{
      key: string;
      canExport: boolean;
      canRequestExport: boolean;
    }>;
    expect(rec.find((r) => r.key === 'candidates')).toMatchObject({
      canExport: true,
      canRequestExport: false,
    });
    expect(
      (await call('post', 'ae-rec', T, '/export-requests', { reportKey: 'candidates' })).status,
    ).toBe(403); // already allowed: no request needed
  });
  it('wait for the person above, and only they (or an administrator) can decide', async () => {
    const r = await call('post', 'ae-hr', T, '/export-requests', { reportKey: 'candidates' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'pending', approverNames: expect.any(Array) });
    ids.req = r.body.data.id;
    expect(r.body.data.approverNames.length).toBeGreaterThan(0);
    expect(
      (await call('post', 'ae-hr', T, '/export-requests', { reportKey: 'candidates' })).status,
    ).toBe(409); // one open request each
    // the nearest boss is told
    const told = (await call('get', 'ae-mgr', T, '/me/notifications')).body.data as Array<{
      eventKey: string;
      event_key?: string;
    }>;
    expect(told.some((n) => (n.eventKey ?? n.event_key) === 'export.requested')).toBe(true);
    // a colleague with the approval power who is not above the requester cannot see or decide it
    expect((await call('get', 'ae-peer', T, '/export-requests?box=inbox')).body.data).toEqual([]);
    expect(
      (
        await call('post', 'ae-peer', T, `/export-requests/${ids.req}/decide`, {
          decision: 'approve',
        })
      ).status,
    ).toBe(404);
    // the requester cannot approve their own, and has no approval power anyway
    expect(
      (
        await call('post', 'ae-hr', T, `/export-requests/${ids.req}/decide`, {
          decision: 'approve',
        })
      ).status,
    ).toBe(403);
    expect(
      ((await call('get', 'ae-mgr', T, '/export-requests?box=inbox')).body.data as unknown[])
        .length,
    ).toBe(1);
    // nothing can be downloaded while it waits
    expect((await call('post', 'ae-hr', T, `/export-requests/${ids.req}/download`)).status).toBe(
      409,
    );
  });
  it('release the file once, after approval', async () => {
    const ok = await call('post', 'ae-mgr', T, `/export-requests/${ids.req}/decide`, {
      decision: 'approve',
      comment: 'Fine',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({
      status: 'approved',
      decidedByName: expect.any(String),
      approvedUntil: expect.any(String),
    });
    expect(
      (
        await call('post', 'ae-mgr', T, `/export-requests/${ids.req}/decide`, {
          decision: 'reject',
        })
      ).status,
    ).toBe(409); // already decided
    expect((await call('post', 'ae-peer', T, `/export-requests/${ids.req}/download`)).status).toBe(
      403,
    ); // not theirs, and no request power
    const dl = await call('post', 'ae-hr', T, `/export-requests/${ids.req}/download`);
    expect(dl.status).toBe(200);
    expect(dl.body.data.downloadUrl).toEqual(expect.any(String));
    expect((await call('post', 'ae-hr', T, `/export-requests/${ids.req}/download`)).status).toBe(
      409,
    ); // only once
    const mine = (await call('get', 'ae-hr', T, '/export-requests')).body.data as Array<{
      id: string;
      status: string;
    }>;
    expect(mine.find((x) => x.id === ids.req)?.status).toBe('downloaded');
  });
  it('can be rejected, withdrawn, or taken by an administrator', async () => {
    const r1 = (await call('post', 'ae-hr', T, '/export-requests', { reportKey: 'candidates' }))
      .body.data.id as string;
    const no = await call('post', 'ae-mgr', T, `/export-requests/${r1}/decide`, {
      decision: 'reject',
      comment: 'Not now',
    });
    expect(no.body.data).toMatchObject({ status: 'rejected', comment: 'Not now' });
    expect((await call('post', 'ae-hr', T, `/export-requests/${r1}/download`)).status).toBe(409);
    const r2 = (await call('post', 'ae-hr', T, '/export-requests', { reportKey: 'placements' }))
      .body.data.id as string;
    expect((await call('post', 'ae-hr', T, `/export-requests/${r2}/cancel`)).body.data.status).toBe(
      'cancelled',
    );
    expect(
      (await call('post', 'ae-mgr', T, `/export-requests/${r2}/decide`, { decision: 'approve' }))
        .status,
    ).toBe(409);
    // an administrator can always step in, even when the manager has not answered
    const r3 = (await call('post', 'ae-hr', T, '/export-requests', { reportKey: 'candidates' }))
      .body.data.id as string;
    expect(
      (await call('post', 'ae-ca', T, `/export-requests/${r3}/decide`, { decision: 'approve' }))
        .body.data.status,
    ).toBe('approved');
  });
  it('go to any holder of the power when the requester has nobody above them', async () => {
    const r = (await call('post', 'ae-hr2', T, '/export-requests', { reportKey: 'candidates' }))
      .body.data;
    expect(r.approverNames.length).toBeGreaterThan(1);
    expect(
      (await call('post', 'ae-peer', T, `/export-requests/${r.id}/decide`, { decision: 'approve' }))
        .status,
    ).toBe(200);
  });
  it('stay inside the company', async () => {
    expect((await call('get', 'ae-urec', U, '/export-requests?box=inbox')).status).toBe(403); // no request or approval power there
    expect(
      (
        await call('post', 'ae-urec', U, `/export-requests/${ids.req}/decide`, {
          decision: 'approve',
        })
      ).status,
    ).toBe(403);
  });
});
