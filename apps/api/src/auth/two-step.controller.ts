import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { twoStepCode, twoStepSetup, type TwoStepProof, type TwoStepStatus } from '@convoy/contracts';
import { Database } from '../db';
import { ApiError, notFound } from '../common/errors';
import { parse } from '../common/zod';
import { NoTenant } from './decorators';
import { LOCAL_AUTH, LocalAuth, verifyPassword } from './local-auth';
import { matchTotp, newTotpSecret, otpauthUri, stepAt } from './totp';
import type { RequestAuth } from './auth-context';

const WINDOW_MS = 15 * 60_000;
const MAX_PER_WINDOW = 15;
/** A work account starting two-step sign-in must have signed in within this long (it has no password to confirm). */
const FRESH_SIGN_IN_SECONDS = 15 * 60;
const BAD_CODE = 'That code is not right. Check the time on your phone is correct, wait for a new code and try again.';

interface TotpRow { secret_sealed: string; enabled: boolean; last_step: string; locked: boolean }

/**
 * Two-step sign-in with an authenticator app, for any account. A right code returns a short-lived proof the web app
 * sends along (X-MFA-Proof); while it lasts, the session counts as multi-factor (see AuthGuard), so critical actions open.
 * Setting it up asks a password account for its password, and a work account for a fresh sign-in, so a session left
 * open somewhere cannot give itself a second factor.
 */
@Controller('auth/two-step')
export class TwoStepController {
  private readonly hits = new Map<string, number[]>();
  constructor(@Inject(Database) private readonly db: Database, @Inject(LOCAL_AUTH) private readonly local: LocalAuth) {}

  private limit(a: RequestAuth): void {
    if (!this.local.enabled) throw notFound('two-step sign-in');
    const now = Date.now();
    const key = a.userId;
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
    if (recent.length >= MAX_PER_WINDOW) throw new ApiError('rate_limited', 429, 'Too many attempts. Please wait a few minutes and try again.');
    this.hits.set(key, [...recent, now]);
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.every((t) => now - t >= WINDOW_MS)) this.hits.delete(k);
  }

  private async row(userId: string): Promise<TotpRow | undefined> {
    return this.db.run({ userId }, async (c) => (await c.query<TotpRow>('SELECT * FROM app.totp_get($1)', [userId])).rows[0]);
  }

  /** Checks a code against the stored secret and spends it. Throws when it is wrong, locked or already used. */
  private async spend(a: RequestAuth, code: string, want: 'enabled' | 'pending'): Promise<void> {
    const r = await this.row(a.userId);
    if (!r || (want === 'enabled') !== r.enabled) {
      throw new ApiError('invalid_state', 409, want === 'enabled' ? 'Two-step sign-in is not switched on for your account.' : 'Start setting up two-step sign-in first.');
    }
    if (r.locked) throw new ApiError('rate_limited', 429, 'Too many wrong codes. Code checks are locked for 15 minutes.');
    const step = matchTotp(this.local.openSecret(a.userId, r.secret_sealed), code);
    const ok = step !== null && step > Number(r.last_step);
    const accepted = await this.db.run({ userId: a.userId }, async (c) =>
      (await c.query<{ ok: boolean }>('SELECT app.totp_record($1,$2,$3) AS ok', [a.userId, step ?? stepAt(Date.now()), ok])).rows[0]?.ok);
    if (!ok || !accepted) throw new ApiError('validation_failed', 422, BAD_CODE, [{ path: 'code', message: 'not the current code' }]);
  }

  private async proof(a: RequestAuth): Promise<{ data: TwoStepProof }> {
    if (!a.subject) throw new ApiError('invalid_state', 409, 'Sign in again and retry.');
    return { data: await this.local.mfaProof(a.subject) };
  }

  @Get() @NoTenant()
  async status(@Req() req: Request): Promise<{ data: TwoStepStatus }> {
    if (!this.local.enabled) throw notFound('two-step sign-in');
    const a = req.auth!;
    const r = await this.row(a.userId);
    if (!r) return { data: { enabled: false, pending: null } };
    if (r.enabled) return { data: { enabled: true, pending: null } };
    // While setting up, the person may need the key again (a reload, a second phone). Only they can see it.
    const secret = this.local.openSecret(a.userId, r.secret_sealed);
    return { data: { enabled: false, pending: { secret, uri: otpauthUri(secret, a.email) } } };
  }

  @Post('setup') @NoTenant() @HttpCode(200)
  async setup(@Req() req: Request, @Body() body: unknown): Promise<{ data: TwoStepStatus }> {
    const a = req.auth!;
    this.limit(a);
    const b = parse(twoStepSetup, body);
    if (a.subject?.startsWith('local:')) {
      if (!b.currentPassword) throw new ApiError('validation_failed', 422, 'Type your password to continue.', [{ path: 'currentPassword', message: 'required' }]);
      const u = (await this.db.pool.query<{ user_id: string; password_hash: string; locked: boolean }>('SELECT * FROM app.password_login_find($1)', [a.email])).rows[0];
      if (!u || u.user_id !== a.userId) throw new ApiError('invalid_state', 409, 'Sign in again and retry.');
      if (u.locked) throw new ApiError('rate_limited', 429, 'Too many wrong passwords. This account is locked for 15 minutes.');
      const ok = await verifyPassword(b.currentPassword, u.password_hash);
      await this.db.pool.query('SELECT app.password_login_record($1,$2)', [u.user_id, ok]);
      if (!ok) throw new ApiError('validation_failed', 422, 'Your password is not right.', [{ path: 'currentPassword', message: 'not your password' }]);
    } else if (!a.issuedAt || Date.now() / 1000 - a.issuedAt > FRESH_SIGN_IN_SECONDS) {
      throw new ApiError('invalid_state', 409, 'For your safety, sign out and sign in again, then set up two-step sign-in within 15 minutes.');
    }
    const secret = newTotpSecret();
    try {
      await this.db.run({ userId: a.userId }, (c) => c.query('SELECT app.totp_begin($1,$2)', [a.userId, this.local.sealSecret(a.userId, secret)]));
    } catch (e) {
      if ((e as { code?: string }).code === 'HT003') throw new ApiError('invalid_state', 409, 'Two-step sign-in is already on for your account.');
      throw e;
    }
    return { data: { enabled: false, pending: { secret, uri: otpauthUri(secret, a.email) } } };
  }

  /** The first right code switches it on, and counts as a check for this session straight away. */
  @Post('enable') @NoTenant() @HttpCode(200)
  async enable(@Req() req: Request, @Body() body: unknown): Promise<{ data: TwoStepProof }> {
    const a = req.auth!;
    this.limit(a);
    await this.spend(a, parse(twoStepCode, body).code, 'pending');
    return this.proof(a);
  }

  @Post('verify') @NoTenant() @HttpCode(200)
  async verify(@Req() req: Request, @Body() body: unknown): Promise<{ data: TwoStepProof }> {
    const a = req.auth!;
    this.limit(a);
    await this.spend(a, parse(twoStepCode, body).code, 'enabled');
    return this.proof(a);
  }

  /** Switching it off takes a right code, so only the person holding the phone can do it. */
  @Post('disable') @NoTenant() @HttpCode(204)
  async disable(@Req() req: Request, @Body() body: unknown): Promise<void> {
    const a = req.auth!;
    this.limit(a);
    await this.spend(a, parse(twoStepCode, body).code, 'enabled');
    await this.db.run({ userId: a.userId }, (c) => c.query('SELECT app.totp_remove($1)', [a.userId]));
  }
}
