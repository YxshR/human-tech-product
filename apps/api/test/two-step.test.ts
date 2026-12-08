import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { World, Tenant, createWorld } from './fixtures';
import { base32Decode, hotp, stepAt } from '../src/auth/totp';

let w: World; let X: Tenant; let emp: string; let emp2: string;
const PW = 'Sunrise-2468';
const bearer = (token: string, t?: Tenant, proof?: string) => ({ Authorization: `Bearer ${token}`, ...(t ? { 'X-Tenant-Id': t.id } : {}), ...(proof ? { 'X-MFA-Proof': proof } : {}) });
const codeAt = (secret: string, offsetSteps = 0) => hotp(base32Decode(secret), stepAt(Date.now()) + offsetSteps);

beforeAll(async () => {
  w = await createWorld();
  X = await w.tenant('ts-a', 'tsa-root');
  emp = await w.employee(X, 'tsa-root-boot', null, { name: 'Esha' });
  emp2 = await w.employee(X, 'tsa-root-boot', null, { name: 'Farid' });
});
afterAll(() => w.close());

describe('two-step sign-in', () => {
  let rootToken: string; let secret: string; let proof: string; let used: string;
  const critical = (token: string, p?: string) => w.h.http().post('/access/login-codes').set(bearer(token, X, p))
    .send({ employeeId: emp, email: 'esha@corp.test', roleKeys: ['employee', 'hr_admin'] });

  it('without a second factor a critical action is refused with mfa_required', async () => {
    rootToken = await w.h.token('tsa-root');
    const r = await critical(rootToken);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('mfa_required');
    expect((await w.h.http().get('/auth/two-step').set(bearer(rootToken))).body.data).toEqual({ enabled: false, pending: null });
  });

  it('setting up gives a key (also shown again while pending), stored encrypted', async () => {
    const r = await w.h.http().post('/auth/two-step/setup').set(bearer(rootToken)).send({});
    expect(r.status).toBe(200);
    secret = r.body.data.pending.secret;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(r.body.data.pending.uri).toContain(`secret=${secret}`);
    expect((await w.h.http().get('/auth/two-step').set(bearer(rootToken))).body.data.pending.secret).toBe(secret);
    const stored = await w.admin.query('SELECT secret_sealed, enabled_at FROM user_totp');
    expect(stored.rows).toHaveLength(1); expect(stored.rows[0].secret_sealed).not.toContain(secret); expect(stored.rows[0].enabled_at).toBeNull();
    await expect(w.app.query('SELECT 1 FROM user_totp')).rejects.toThrow(/permission denied/);
  });

  it('a wrong code does not switch it on; the right one does and returns a proof', async () => {
    expect((await w.h.http().post('/auth/two-step/enable').set(bearer(rootToken)).send({ code: '000000' })).status).toBe(422);
    expect((await w.h.http().post('/auth/two-step/enable').set(bearer(rootToken)).send({ code: 'abc' })).status).toBe(422);
    used = codeAt(secret);
    const r = await w.h.http().post('/auth/two-step/enable').set(bearer(rootToken)).send({ code: used });
    expect(r.status).toBe(200);
    proof = r.body.data.token;
    expect((await w.h.http().get('/auth/two-step').set(bearer(rootToken))).body.data).toEqual({ enabled: true, pending: null });
    expect((await w.h.http().post('/auth/two-step/setup').set(bearer(rootToken)).send({})).status).toBe(409);
  });

  it('with the proof the critical action goes through; the proof alone is not a session and is worth nothing to others', async () => {
    expect((await critical(rootToken, proof)).status).toBe(201);
    expect((await w.h.http().get('/me').set(bearer(proof))).status).toBe(401);
    await w.member(X, 'tsa-root-boot', 'ts-other', ['company_admin']);
    const other = await w.h.token('ts-other');
    const r = await w.h.http().post('/access/login-codes').set(bearer(other, X, proof)).send({ employeeId: emp2, email: 'farid@corp.test', roleKeys: ['employee', 'hr_admin'] });
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('mfa_required');
  });

  it('a code works only once; a later code verifies again', async () => {
    expect((await w.h.http().post('/auth/two-step/verify').set(bearer(rootToken)).send({ code: used })).status).toBe(422);
    expect((await w.h.http().post('/auth/two-step/verify').set(bearer(rootToken)).send({ code: codeAt(secret, 1) })).status).toBe(200);
  });

  it('switching it off needs a right code', async () => {
    await w.admin.query('UPDATE user_totp SET last_step = last_step - 5');
    expect((await w.h.http().post('/auth/two-step/disable').set(bearer(rootToken)).send({ code: '123456' })).status).toBe(422);
    expect((await w.h.http().post('/auth/two-step/disable').set(bearer(rootToken)).send({ code: codeAt(secret) })).status).toBe(204);
    expect((await w.h.http().get('/auth/two-step').set(bearer(rootToken))).body.data).toEqual({ enabled: false, pending: null });
  });

  it('a password account must type its password to start; five wrong codes lock code checks', async () => {
    const issued = await w.h.http().post('/access/login-codes').set(await w.as('tsa-root', X, { mfa: true })).send({ employeeId: emp2, email: 'farid@corp.test' });
    expect(issued.status).toBe(201);
    const act = await w.h.http().post('/auth/password/activate').send({ email: 'farid@corp.test', code: issued.body.data.code, password: PW });
    expect(act.status).toBe(200);
    const t = act.body.data.token as string;
    expect((await w.h.http().post('/auth/two-step/setup').set(bearer(t)).send({})).status).toBe(422);
    expect((await w.h.http().post('/auth/two-step/setup').set(bearer(t)).send({ currentPassword: 'Wrong-1234' })).status).toBe(422);
    const ok = await w.h.http().post('/auth/two-step/setup').set(bearer(t)).send({ currentPassword: PW });
    expect(ok.status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await w.h.http().post('/auth/two-step/enable').set(bearer(t)).send({ code: '000000' })).status).toBe(422);
    expect((await w.h.http().post('/auth/two-step/enable').set(bearer(t)).send({ code: codeAt(ok.body.data.pending.secret) })).status).toBe(429);
  });
});

describe('two-step functions in the database', () => {
  it('act only for the user set on the transaction, never for someone else', async () => {
    const me = w.users['tsa-root']!; const other = w.users['tsa-root-boot']!;
    const as = async (userId: string | null, sql: string, args: unknown[]) => {
      const c = await w.app.connect();
      try {
        await c.query('BEGIN');
        if (userId) await c.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
        return await c.query(sql, args);
      } finally { await c.query('ROLLBACK'); c.release(); }
    };
    await expect(as(me, 'SELECT * FROM app.totp_get($1)', [me])).resolves.toBeTruthy();   // one's own: fine
    for (const [sql, args] of [
      ['SELECT * FROM app.totp_get($1)', [me]], ['SELECT app.totp_remove($1)', [me]],
      ['SELECT app.totp_record($1, 1, true)', [me]], ['SELECT app.totp_begin($1, $2)', [me, 'x']],
    ] as Array<[string, unknown[]]>) {
      await expect(as(other, sql, args)).rejects.toThrow(/your own account/);
      await expect(as(null, sql, args)).rejects.toThrow(/your own account/);
    }
  });
});
