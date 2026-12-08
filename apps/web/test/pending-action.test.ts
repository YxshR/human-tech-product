import { beforeEach, describe, expect, it, vi } from 'vitest';

// A cookie jar standing in for next/headers, remembering the options each cookie was set with.
const jar = new Map<string, { value: string; path?: string; maxAge?: number; httpOnly?: boolean }>();
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) && jar.get(name)!.maxAge !== 0 ? { value: jar.get(name)!.value } : undefined),
    set: (o: { name: string; value: string; path?: string; maxAge?: number; httpOnly?: boolean }) => { jar.set(o.name, o); },
  }),
}));

const { savePending, peekPending, takePending, keepable } = await import('@/lib/pending-action');
const action = { path: '/access/users/u1/roles', method: 'PUT', body: { roleKeys: ['hr_admin'] }, back: '/access?tab=users', ok: 'Roles updated', userId: 'u1', tenantId: 't1', at: Date.now() };

describe('the form kept during a two-step check', () => {
  beforeEach(() => { jar.clear(); process.env.WEB_COOKIE_SECRET = 'test-secret-for-pending-actions'; });

  it('is stored encrypted, only for /verify, short-lived, and read back once', async () => {
    expect(await savePending(action)).toBe(true);
    const c = jar.get('ht_pending')!;
    expect(c).toMatchObject({ path: '/verify', maxAge: 600, httpOnly: true });
    expect(c.value).not.toContain('hr_admin');            // not readable as it is
    expect(await peekPending()).toEqual(action);
    expect(await takePending()).toEqual(action);
    expect(await takePending()).toBeNull();               // used once
  });
  it('a changed cookie, an old one, or another secret is ignored', async () => {
    await savePending(action);
    const v = jar.get('ht_pending')!.value;
    jar.set('ht_pending', { value: v.slice(0, -4) + (v.endsWith('AAAA') ? 'BBBB' : 'AAAA') });
    expect(await peekPending()).toBeNull();
    await savePending({ ...action, at: Date.now() - 11 * 60_000 });
    expect(await peekPending()).toBeNull();
    await savePending(action);
    process.env.WEB_COOKIE_SECRET = 'another-secret';
    expect(await peekPending()).toBeNull();
  });
  it('never keeps bank details, and keeps nothing without a secret', async () => {
    expect(keepable('/employees/e1/bank')).toBe(false);
    expect(keepable('/bank-details/b1/verify')).toBe(false);
    expect(await savePending({ ...action, path: '/employees/e1/bank' })).toBe(false);
    delete process.env.WEB_COOKIE_SECRET; delete process.env.OIDC_CLIENT_SECRET;
    expect(await savePending(action)).toBe(false);
    expect(jar.has('ht_pending')).toBe(false);
  });
});
