import 'server-only';
import { headers as requestHeaders } from 'next/headers';
import { redirect } from 'next/navigation';
import { env } from './env';
import { getAccessToken, getMfaProof, getTenantId } from './session';

export class ApiFailure extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: Array<{ path: string; message: string }>) {
    super(message);
  }
}

interface Opts {
  method?: string; body?: unknown; rawBody?: Buffer; contentType?: string; tenant?: boolean; query?: Record<string, string | undefined>;
  /** A two-step proof received in this same request (its cookie is only sent from the next request on). */
  mfaProof?: string;
}

/** Server-side API client. The browser never sees the access token or talks to the API directly. */
export async function api<T>(path: string, opts: Opts = {}): Promise<T> {
  const token = await getAccessToken();
  if (!token) redirect('/login');
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const proof = opts.mfaProof ?? await getMfaProof();
  if (proof) headers['X-MFA-Proof'] = proof;
  if (opts.tenant !== false) {
    const t = await getTenantId();
    if (t) headers['X-Tenant-Id'] = t;
  }
  if (opts.rawBody !== undefined) headers['Content-Type'] = opts.contentType ?? 'application/octet-stream';
  else if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const qs = opts.query ? '?' + new URLSearchParams(Object.entries(opts.query).filter(([, v]) => v) as Array<[string, string]>).toString() : '';
  const method = opts.method ?? 'GET';
  let res: Response;
  try {
    res = await fetch(`${env('API_URL').replace(/\/$/, '')}${path}${qs}`, {
      method, headers, body: opts.rawBody !== undefined ? new Uint8Array(opts.rawBody) : opts.body !== undefined ? JSON.stringify(opts.body) : undefined, cache: 'no-store',
    });
  } catch (e) {
    // The API could not be reached at all. Logged so the server log names the call behind a "could not be loaded" page.
    console.error(`[api] ${method} ${path} unreachable: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
  if (res.status === 401) redirect(`/auth/refresh?returnTo=${encodeURIComponent((await requestHeaders()).get('x-return-to') ?? '/')}`);
  const json = (await res.json().catch(() => null)) as { error?: { code: string; message: string; requestId?: string; fields?: Array<{ path: string; message: string }> } } | null;
  if (res.status === 204) return null as T;
  // A refusal or a missing item is routine; anything else ends up as an error page, so the log says which call it was.
  // The request id is the one the API wrote in its own log for the same call.
  if (!res.ok && res.status !== 403 && res.status !== 404 && !(res.status === 422 && json?.error?.fields?.length)) {
    console.error(`[api] ${method} ${path} -> ${res.status} ${json?.error?.code ?? 'no_body'}${json?.error?.requestId ? ` request ${json.error.requestId}` : ''}: ${json?.error?.message ?? ''}`);
  }
  if (!res.ok) throw new ApiFailure(res.status, json?.error?.code ?? 'internal_error', json?.error?.message ?? 'Request failed', json?.error?.fields);
  return json as T;
}
