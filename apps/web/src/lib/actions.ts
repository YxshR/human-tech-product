'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { api, ApiFailure } from './api';
import { MFA_COOKIE, getTenantId, mfaCookie } from './session';
import { myUserId } from './data';
import { savePending, takePending } from './pending-action';
import { FormError, buildBody, safeApiPath, safePath, withParam } from './form-body';

/**
 * One server action for every form in the app. The form says what to call (`_path`, `_method`), where to go back to (`_back`)
 * and what to tell the person (`_ok`). The API still decides whether the person may do it.
 * `_then` can send them to a new page, with `{id}` replaced by the id of what was just created.
 */
export async function submit(fd: FormData): Promise<void> {
  const back = safePath(fd.get('_back'), '/');
  const path = safeApiPath(fd.get('_path'));
  const method = String(fd.get('_method') ?? 'POST').toUpperCase();
  const ok = String(fd.get('_ok') ?? 'Saved');
  const then = typeof fd.get('_then') === 'string' ? String(fd.get('_then')) : undefined;
  if (!path || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) redirect(withParam(back, 'error', 'This action is not available.'));
  let dest = withParam(back, 'ok', ok);
  let body: unknown;
  try {
    body = method === 'DELETE' ? undefined : buildBody(fd.entries());
    const res = await api<{ data?: { id?: string; token?: string; expiresIn?: number } } | null>(path, { method, body });
    // A right two-step code: keep the proof for this browser, so critical actions open for a while.
    const proof = (path === '/auth/two-step/enable' || path === '/auth/two-step/verify') ? res?.data?.token : undefined;
    if (proof) (await cookies()).set(mfaCookie(proof, res?.data?.expiresIn ?? 3600));
    if (path === '/auth/two-step/disable') (await cookies()).delete(MFA_COOKIE);
    dest = destination(res, then, back, ok, dest);
    // The action that sent them here to verify is finished now, with what they had already filled in.
    if (proof) dest = (await finishPending(proof)) ?? dest;
  } catch (e) {
    if (e instanceof FormError) dest = withParam(back, 'error', `${fieldLabel(e.path)}: ${e.message}.`);
    else if (e instanceof ApiFailure && e.code === 'mfa_required') {
      await keepForAfterVerify({ path, method, body, back, ok, then });
      dest = verifyFirst(back);
    } else if (e instanceof ApiFailure) dest = withParam(back, 'error', explain(e));
    else dest = withParam(back, 'error', unreachable(e));
  }
  redirect(dest);
}

/** Where to go after a success: `_then` (with `{id}` filled in) or back with the ok message. */
function destination(res: { data?: { id?: string } } | null, then: string | undefined, back: string, ok: string, dflt: string): string {
  if (then?.includes('{id}') && res?.data?.id) return safePath(then.replace('{id}', encodeURIComponent(res.data.id)), dflt);
  if (then && !then.includes('{id}')) return withParam(safePath(then, back), 'ok', ok);
  return dflt;
}

async function keepForAfterVerify(c: { path: string; method: string; body: unknown; back: string; ok: string; then?: string }): Promise<void> {
  const userId = await myUserId().catch(() => null);
  if (userId) await savePending({ ...c, userId, tenantId: (await getTenantId()) ?? null, at: Date.now() }).catch(() => false);
}

/** Sends the kept action again with the fresh proof. Only for the same person, in the same company. */
async function finishPending(proof: string): Promise<string | null> {
  const p = await takePending();
  if (!p || p.userId !== (await myUserId().catch(() => null)) || p.tenantId !== ((await getTenantId()) ?? null)) return null;
  try {
    const res = await api<{ data?: { id?: string } } | null>(p.path, { method: p.method, body: p.body, mfaProof: proof });
    return destination(res, p.then, p.back, p.ok, withParam(p.back, 'ok', p.ok));
  } catch (e) {
    if (e instanceof ApiFailure) return withParam(p.back, 'error', explain(e));
    return withParam(p.back, 'error', unreachable(e));
  }
}

/** The action needs a second factor: ask for a two-step code, then come back to where the person was. */
function verifyFirst(back: string): string {
  return `/verify?returnTo=${encodeURIComponent(back)}`;
}

/** Uploads the chosen file as raw bytes (documents, CSV imports). `_path` receives the file as the body. */
export async function upload(fd: FormData): Promise<void> {
  const back = safePath(fd.get('_back'), '/');
  const path = safeApiPath(fd.get('_path'));
  const file = fd.get('file');
  const ok = String(fd.get('_ok') ?? 'Uploaded');
  if (!path || !(file instanceof File) || file.size === 0) redirect(withParam(back, 'error', 'Choose a file first.'));
  let dest = withParam(back, 'ok', ok);
  try {
    const res = await api<{ data?: { id?: string } } | null>(path, { method: String(fd.get('_method') ?? 'POST'), rawBody: Buffer.from(await file.arrayBuffer()), contentType: String(fd.get('_type') ?? (file.type || 'application/octet-stream')) });
    const then = fd.get('_then');
    if (typeof then === 'string' && then.includes('{id}') && res?.data?.id) dest = safePath(then.replace('{id}', encodeURIComponent(res.data.id)), dest);
  } catch (e) {
    if (e instanceof ApiFailure && e.code === 'mfa_required') dest = verifyFirst(back);
    else if (e instanceof ApiFailure) dest = withParam(back, 'error', explain(e)); else dest = withParam(back, 'error', unreachable(e));
  }
  redirect(dest);
}

/** `changes.currentAddress.postalCode` → "Postal code"; `leaveTypeId` → "Leave type". Field names are for code, not for people. */
function fieldLabel(path: string): string {
  const last = path.split('.').filter((k) => !/^\d+$/.test(k)).pop() ?? path;
  const words = last.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/\s+ids?$/i, '').trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'This field';
}

/** Says what went wrong in words a person can act on. */
function explain(e: ApiFailure): string {
  if (e.code === 'mfa_required') return 'This needs two-step verification. Turn it on under your name (top right) → Settings → Two-step sign-in, then try again.';
  // A specific reason from the API (e.g. "You cannot change your own roles") is more use than the generic one.
  if (e.status === 403) return e.message && e.message !== 'You do not have permission to do this' && e.message !== 'Request failed' ? `${e.message}.`.replace(/\.\.$/, '.') : 'Your role does not allow this. Ask a company administrator if you need it.';
  if (e.status === 429) return 'Too many attempts in a short time. Please wait a minute and try again.';
  if (e.status >= 500) return 'Something went wrong on our side and nothing was saved. Please try again in a moment.';
  if (e.status === 409 && /conflicts with existing data/i.test(e.message)) return 'Nothing was saved because this clashes with something that already exists: usually a code, name or date that is already in use, or a colleague changed the same record a moment ago. Check what you entered, or reload the page and try again.';
  const fields = (e.fields ?? []).filter((f) => !e.message.includes(f.message)).slice(0, 4).map((f) => `${f.path ? `${fieldLabel(f.path)}: ` : ''}${f.message}`).join('; ');
  return fields ? `${e.message} — ${fields}` : e.message;
}

/**
 * Anything that is not an answer from the API: Next's own redirects must carry on; a network failure (API restarting,
 * connection dropped) becomes a message on the same page instead of a crash, so what the person typed is not lost to an error screen.
 */
function unreachable(e: unknown): string {
  if (typeof (e as { digest?: unknown })?.digest === 'string' && (e as { digest: string }).digest.startsWith('NEXT_')) throw e;
  console.error('form action failed', e);
  return 'We could not reach the server, so nothing was saved. Check your connection and try again.';
}

/** Employee document upload: describe the file to the API (size and fingerprint are computed here), then send its bytes. */
/** A file handed in with a task that was given to you: the same declare-then-send steps as a document. */
export async function uploadTaskFile(fd: FormData): Promise<void> {
  const { createHash } = await import('node:crypto');
  const back = safePath(fd.get('_back'), '/tasks');
  const taskId = String(fd.get('taskId') ?? '');
  const file = fd.get('file');
  if (!/^[0-9a-f-]{36}$/i.test(taskId) || !(file instanceof File) || file.size === 0) redirect(withParam(back, 'error', 'Choose a file first.'));
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentType = file.type;
  let dest = withParam(back, 'ok', 'File attached to the task');
  try {
    const meta = { filename: file.name.replace(/[\\/\0]/g, '_').slice(0, 150) || 'file', contentType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    const created = await api<{ data: { upload: { path: string } } }>(`/me/tasks/${taskId}/attachment`, { method: 'POST', body: meta });
    await api(created.data.upload.path, { method: 'PUT', rawBody: bytes, contentType });
  } catch (e) {
    if (e instanceof ApiFailure && e.code === 'mfa_required') dest = verifyFirst(back);
    else if (e instanceof ApiFailure) dest = withParam(back, 'error', explain(e)); else dest = withParam(back, 'error', unreachable(e));
  }
  redirect(dest);
}

export async function uploadDocument(fd: FormData): Promise<void> {
  const { createHash } = await import('node:crypto');
  const back = safePath(fd.get('_back'), '/');
  const employeeId = String(fd.get('employeeId') ?? '');
  const file = fd.get('file');
  if (!/^[0-9a-f-]{36}$/i.test(employeeId) || !(file instanceof File) || file.size === 0) redirect(withParam(back, 'error', 'Choose a file first.'));
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentType = file.type;
  const expiresOn = String(fd.get('expiresOn') ?? '');
  let dest = withParam(back, 'ok', 'Document uploaded');
  try {
    const meta = {
      documentType: String(fd.get('documentType') ?? 'other'), ...(String(fd.get('title') ?? '').trim() ? { title: String(fd.get('title')).trim() } : {}),
      filename: file.name.replace(/[\\/\0]/g, '_').slice(0, 150) || 'document', contentType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
      ...(expiresOn ? { expiresOn } : {}),
      ...(/^[0-9a-f-]{36}$/i.test(String(fd.get('educationId') ?? '')) ? { educationId: String(fd.get('educationId')) } : {}),
      ...(/^[0-9a-f-]{36}$/i.test(String(fd.get('previousEmploymentId') ?? '')) ? { previousEmploymentId: String(fd.get('previousEmploymentId')) } : {}),
    };
    const created = await api<{ data: { upload: { path: string } } }>(`/employees/${employeeId}/documents`, { method: 'POST', body: meta });
    await api(created.data.upload.path, { method: 'PUT', rawBody: bytes, contentType });
  } catch (e) {
    if (e instanceof ApiFailure && e.code === 'mfa_required') dest = verifyFirst(back);
    else if (e instanceof ApiFailure) dest = withParam(back, 'error', explain(e)); else dest = withParam(back, 'error', unreachable(e));
  }
  redirect(dest);
}
