import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { isProd } from './env';

/**
 * A form sent when the action needed two-step sign-in. It is kept, encrypted, while the person enters a code, and sent
 * again straight after a right code, so they do not have to fill the form in a second time.
 *
 * - Encrypted (AES-256-GCM) with a key derived from a server secret; with no secret configured nothing is kept, and the
 *   person simply repeats the action as before.
 * - Only sent back to /verify, where the code is entered; gone after 10 minutes, after use, or if anything about it is off.
 * - Bound to the person and the company it was made in. Bank account numbers are never kept, encrypted or not.
 */
export interface PendingAction {
  path: string; method: string; body: unknown; back: string; ok: string; then?: string;
  userId: string; tenantId: string | null; at: number;
}

const COOKIE = 'ht_pending';
const MAX_AGE_SEC = 600;
const MAX_LEN = 3500;

function key(): Buffer | null {
  const secret = process.env.WEB_COOKIE_SECRET || process.env.OIDC_CLIENT_SECRET;
  return secret ? createHash('sha256').update(`convoy:pending-action:v1:${secret}`).digest() : null;
}

/** Forms carrying bank details are never kept. */
export const keepable = (path: string) => !/\/bank(-details)?(\/|$)/.test(path);

export async function savePending(p: PendingAction): Promise<boolean> {
  const k = key();
  if (!k || !keepable(p.path)) return false;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([c.update(JSON.stringify(p), 'utf8'), c.final()]);
  const value = Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url');
  if (value.length > MAX_LEN) return false;
  (await cookies()).set({ name: COOKIE, value, httpOnly: true, secure: isProd(), sameSite: 'lax', path: '/verify', maxAge: MAX_AGE_SEC });
  return true;
}

/** Reads it without removing it (the verify page says what will be finished). */
export async function peekPending(): Promise<PendingAction | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  const k = key();
  if (!raw || !k) return null;
  try {
    const b = Buffer.from(raw, 'base64url');
    const d = createDecipheriv('aes-256-gcm', k, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const p = JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')) as PendingAction;
    return Date.now() - p.at < MAX_AGE_SEC * 1000 && keepable(p.path) ? p : null;
  } catch {
    return null;
  }
}

export async function takePending(): Promise<PendingAction | null> {
  const p = await peekPending();
  (await cookies()).set({ name: COOKIE, value: '', httpOnly: true, secure: isProd(), sameSite: 'lax', path: '/verify', maxAge: 0 });
  return p;
}
