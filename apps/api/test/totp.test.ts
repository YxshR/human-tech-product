import { describe, expect, it } from 'vitest';
import { LocalAuth } from '../src/auth/local-auth';
import { base32Decode, base32Encode, hotp, matchTotp, newTotpSecret, otpauthUri, stepAt } from '../src/auth/totp';

const SECRET = 'a-long-deployment-secret-0123456789abcdef';
const RFC_KEY = base32Encode(Buffer.from('12345678901234567890'));

describe('authenticator codes (RFC 6238)', () => {
  it('matches the RFC 6238 SHA-1 test vectors (last 6 digits)', () => {
    const key = base32Decode(RFC_KEY);
    expect(hotp(key, stepAt(59_000))).toBe('287082');
    expect(hotp(key, stepAt(1_111_111_109_000))).toBe('081804');
    expect(hotp(key, stepAt(1_234_567_890_000))).toBe('005924');
    expect(hotp(key, stepAt(2_000_000_000_000))).toBe('279037');
  });
  it('base32 round-trips, and a new secret is 160 bits', () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
    expect(base32Decode('gezd gnbv-gy3t qojq')).toEqual(Buffer.from('1234567890'));
  });
  it('accepts the current code and one step either side, and nothing else', () => {
    const now = 1_700_000_000_000; const key = base32Decode(RFC_KEY); const step = stepAt(now);
    expect(matchTotp(RFC_KEY, hotp(key, step), now)).toBe(step);
    expect(matchTotp(RFC_KEY, hotp(key, step - 1), now)).toBe(step - 1);
    expect(matchTotp(RFC_KEY, hotp(key, step + 1), now)).toBe(step + 1);
    expect(matchTotp(RFC_KEY, hotp(key, step - 2), now)).toBeNull();
    expect(matchTotp(RFC_KEY, '12345', now)).toBeNull();
    expect(matchTotp(RFC_KEY, 'abcdef', now)).toBeNull();
  });
  it('builds the address authenticator apps read', () => {
    expect(otpauthUri('ABC', 'a@corp.test')).toBe('otpauth://totp/Convoy%3Aa%40corp.test?secret=ABC&issuer=Convoy&algorithm=SHA1&digits=6&period=30');
  });
});

describe('two-step secrets and proofs', () => {
  const sub = 'local:6f183a6b-9975-45b6-a2af-90a3c8167de8';
  it('a sealed secret opens only for the same user and deployment', async () => {
    const a = await LocalAuth.create('iss', 'aud', { secret: SECRET });
    const sealed = a.sealSecret('u1', 'JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect((await LocalAuth.create('iss', 'aud', { secret: SECRET })).openSecret('u1', sealed)).toBe('JBSWY3DPEHPK3PXP');
    expect(() => a.openSecret('u2', sealed)).toThrow();
    const other = await LocalAuth.create('iss', 'aud', { secret: SECRET + 'x' });
    expect(() => other.openSecret('u1', sealed)).toThrow();
  });
  it('a proof counts only for the identity it was made for, and is never a session', async () => {
    const a = await LocalAuth.create('iss', 'aud', { secret: SECRET });
    const { token } = await a.mfaProof(sub);
    expect(await a.checkMfaProof(token, sub)).toBe(true);
    expect(await a.checkMfaProof(token, 'local:someone-else')).toBe(false);
    expect(await (await LocalAuth.create('iss', 'aud', { secret: SECRET + 'x' })).checkMfaProof(token, sub)).toBe(false);
    const never = { verify: async () => { throw new Error('went to the identity provider'); } };
    await expect(a.wrap(never).verify(token)).rejects.toThrow();
    const { token: session } = await a.sign({ subject: sub, email: 'a@corp.test', name: 'A' });
    expect(await a.checkMfaProof(session, sub)).toBe(false);
  });
});
