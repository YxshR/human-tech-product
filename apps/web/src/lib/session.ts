import { cookies } from 'next/headers';
import { isProd } from './env';

export const SESSION_COOKIE = 'ht_session';
export const TENANT_COOKIE = 'ht_tenant';
const base = () => ({ httpOnly: true, secure: isProd(), sameSite: 'lax' as const, path: '/' });

export async function getAccessToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}
export async function getTenantId(): Promise<string | undefined> {
  return (await cookies()).get(TENANT_COOKIE)?.value;
}
export const sessionCookie = (token: string, maxAgeSec: number) => ({ name: SESSION_COOKIE, value: token, ...base(), maxAge: maxAgeSec });
export const tenantCookie = (id: string) => ({ name: TENANT_COOKIE, value: id, ...base(), maxAge: 60 * 60 * 24 * 30 });
/** Proof of a passed two-step check (see the API's TwoStepController). Sent to the API as X-MFA-Proof; never to the browser's scripts. */
export const MFA_COOKIE = 'ht_mfa';
export const mfaCookie = (proof: string, maxAgeSec: number) => ({ name: MFA_COOKIE, value: proof, ...base(), maxAge: maxAgeSec });
export async function getMfaProof(): Promise<string | undefined> {
  return (await cookies()).get(MFA_COOKIE)?.value;
}
export const REFRESH_COOKIE = 'ht_refresh';
/** Only sent to /auth/* routes, never to pages or the API. */
export const refreshCookie = (token: string) => ({ name: REFRESH_COOKIE, value: token, ...base(), path: '/auth', maxAge: 60 * 60 * 24 * 30 });
/** A one-off message for the sign-in pages (why it did not work). Kept out of the address bar; gone after half a minute. */
export const AUTH_MSG_COOKIE = 'ht_auth_msg';
export const authMsgCookie = (message: string) => ({ name: AUTH_MSG_COOKIE, value: message.slice(0, 300), ...base(), maxAge: 30 });
export async function readAuthMsg(): Promise<string | undefined> {
  return (await cookies()).get(AUTH_MSG_COOKIE)?.value;
}
