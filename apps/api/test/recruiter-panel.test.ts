import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { periodRange } from '../src/recruitment/recruiter.service';
import { World, Tenant, createWorld } from './fixtures';

let w: World; let T: Tenant; let U: Tenant;
const ids: Record<string, string> = {};
type M = 'get' | 'post' | 'patch' | 'put' | 'delete';
const call = async (m: M, sub: string, t: Tenant, path: string, body?: object, mfa = true) => w.h.http()[m](path).set(await w.as(sub, t, { mfa })).send(body);
const rec = (m: M, p: string, b?: object) => call(m, 'rp-rec', T, p, b);
const rec2 = (m: M, p: string, b?: object) => call(m, 'rp-rec2', T, p, b);
const admin = (m: M, p: string, b?: object) => call(m, 'rpa-root', T, p, b);
let seq = 0;
const cand = (o: object = {}) => rec('post', '/candidates', { firstName: 'Cand', lastName: `P${++seq}`, phone: `+9198200${String(10000 + seq)}`, ...o });
const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

beforeAll(async () => {
  w = await createWorld();
  T = await w.tenant('rp-a', 'rpa-root'); U = await w.tenant('rp-b', 'rpb-root');
  await w.member(T, 'rpa-root-boot', 'rp-rec', ['recruiter']);
  await w.member(T, 'rpa-root-boot', 'rp-rec2', ['recruiter']);
  await w.member(T, 'rpa-root-boot', 'rp-hr', ['hr_admin']);
  await w.member(T, 'rpa-root-boot', 'rp-emp', ['employee'], [T.branch]);
  await w.member(U, 'rpb-root-boot', 'rp-urec', ['recruiter']);
  ids.recEmp = await w.employee(T, 'rpa-root-boot', 'rp-rec', { name: 'Kiran', joined: '2024-01-01' });
  ids.emp = await w.employee(T, 'rpa-root-boot', 'rp-emp', { name: 'Esha', joined: '2024-01-01' });
  ids.client = (await rec('post', '/clients', { code: 'ACME', name: 'Acme' })).body.data.id;
});
afterAll(() => w.close());

describe('periods follow the financial year', () => {
  it('month, quarter, half-year and year containing a date (April start)', () => {
    expect(periodRange('2026-11-24', 'month', 4)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(periodRange('2026-11-24', 'quarter', 4)).toMatchObject({ from: '2026-10-01', to: '2026-12-31', months: ['2026-10', '2026-11', '2026-12'] });
    expect(periodRange('2027-02-10', 'quarter', 4)).toMatchObject({ from: '2027-01-01', to: '2027-03-31' });
    expect(periodRange('2026-11-24', 'half_year', 4)).toMatchObject({ from: '2026-10-01', to: '2027-03-31' });
    expect(periodRange('2027-02-28', 'year', 4)).toMatchObject({ from: '2026-04-01', to: '2027-03-31' });
    expect(periodRange('2026-02-15', 'month', 1)).toMatchObject({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodRange('2026-05-15', 'year', 1)).toMatchObject({ from: '2026-01-01', to: '2026-12-31' });
  });
});

describe('job descriptions', () => {
  it('carry a description, skills, experience range and budget', async () => {
    const r = await rec('post', '/job-requirements', { code: 'J-1', title: 'Java Developer', clientId: ids.client, openings: 1, description: 'Build things', skills: ['Java', 'Java', 'SQL'], experienceMinMonths: 24, experienceMaxMonths: 60, budget: '10-14 LPA' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ description: 'Build things', skills: ['Java', 'SQL'], experienceMinMonths: 24, experienceMaxMonths: 60, budget: '10-14 LPA', activeCandidates: 0 });
    ids.job = r.body.data.id;
    expect((await rec('post', '/job-requirements', { code: 'J-2', title: 'Bad', experienceMinMonths: 60, experienceMaxMonths: 12 })).status).toBe(422);
    expect((await rec('patch', `/job-requirements/${ids.job}`, { experienceMaxMonths: 12 })).status).toBe(422);
    expect((await rec('patch', `/job-requirements/${ids.job}`, { description: null })).body.data.description).toBeNull();
  });
});

describe('daily calling', () => {
  it('records the call, logs it, and leaves the stage alone', async () => {
    const c = (await cand({ jobRequirementId: ids.job, clientId: ids.client })).body.data;
    ids.cand = c.id;
    expect(c).toMatchObject({ callStatus: 'not_called', lastCalledAt: null });
    const r = await rec('post', `/candidates/${c.id}/call`, { callStatus: 'interested', note: 'Keen, 30 days notice' });
    expect(r.status).toBe(200); expect(r.body.data).toMatchObject({ callStatus: 'interested', stage: 'lead_new' }); expect(r.body.data.lastCalledAt).toBeTruthy();
    const acts = (await rec('get', `/candidates/${c.id}/activities`)).body.data;
    expect(acts[0]).toMatchObject({ type: 'call', body: 'Call: interested. Keen, 30 days notice' });
    expect((await rec('post', `/candidates/${c.id}/call`, { callStatus: 'not_called' })).status).toBe(422);
    expect((await rec('post', `/candidates/${c.id}/call`, { callStatus: 'interested', callBackAt: new Date().toISOString() })).status).toBe(422);
    expect((await call('post', 'rp-emp', T, `/candidates/${c.id}/call`, { callStatus: 'busy' })).status).toBe(403);
    expect((await call('post', 'rp-urec', U, `/candidates/${c.id}/call`, { callStatus: 'busy' })).status).toBe(404);
  });
  it('a call-back time becomes a follow-up', async () => {
    const c = (await cand()).body.data;
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const r = await rec('post', `/candidates/${c.id}/call`, { callStatus: 'call_back', callBackAt: at });
    expect(Date.parse(r.body.data.nextFollowUpAt)).toBe(Date.parse(at));
  });
  it('filters: mine, call status, pipeline, and custom values on request', async () => {
    const other = (await rec2('post', '/candidates', { firstName: 'Other', phone: '+919999000111' })).body.data;
    const mine = (await rec('get', '/candidates?mine=true&limit=100')).body.data.map((x: { id: string }) => x.id);
    expect(mine).toContain(ids.cand); expect(mine).not.toContain(other.id);
    expect((await rec('get', '/candidates?callStatus=interested')).body.data.map((x: { id: string }) => x.id)).toEqual([ids.cand]);
    expect((await rec('get', '/candidates?mine=true&pipeline=true')).body.data.map((x: { id: string }) => x.id)).toContain(ids.cand);
    expect((await rec('get', '/candidates?callStatus=bogus')).status).toBe(422);
  });
});

describe('placements with a client', () => {
  it('a selected candidate placed with a client joins without becoming an employee; in-house candidates still convert', async () => {
    const inHouse = (await cand()).body.data;
    await rec('post', `/candidates/${inHouse.id}/stage`, { stage: 'selected_offer' });
    expect((await rec('post', `/candidates/${inHouse.id}/stage`, { stage: 'joined' })).status).toBe(409);
    expect((await rec('post', `/candidates/${ids.cand}/stage`, { stage: 'joined' })).status).toBe(409);   // not selected yet: the stage machine refuses
    await rec('post', `/candidates/${ids.cand}/stage`, { stage: 'selected_offer' });
    const j = await rec('post', `/candidates/${ids.cand}/stage`, { stage: 'joined' });
    expect(j.status).toBe(200); expect(j.body.data).toMatchObject({ stage: 'joined', convertedEmployeeId: null });
    expect((await rec('get', `/job-requirements/${ids.job}`)).body.data).toMatchObject({ filled: 1, status: 'filled' });
    const p = (await rec('get', '/placements?mine=true')).body.data;
    expect(p).toEqual([expect.objectContaining({ candidateId: ids.cand, clientName: 'Acme', joinedOn: istToday() })]);
    expect((await rec2('get', '/placements?mine=true')).body.data).toEqual([]);
  });
});

describe('interviews', () => {
  it('scheduling moves an early candidate to the interview stage and tells their recruiter', async () => {
    const c = (await cand()).body.data;
    const at = new Date(Date.now() + 86_400_000).toISOString();
    const r = await rec2('post', `/candidates/${c.id}/interviews`, { roundName: 'Round 1', scheduledAt: at, mode: 'video', location: 'https://meet.example/x' });
    expect(r.status).toBe(201); expect(r.body.data).toMatchObject({ candidateId: c.id, status: 'scheduled', recruiterUserId: w.users['rp-rec'] });
    ids.interview = r.body.data.id; ids.icand = c.id;
    expect((await rec('get', `/candidates/${c.id}`)).body.data.stage).toBe('interview');
    const n = await w.admin.query(`SELECT 1 FROM notifications WHERE tenant_id=$1 AND recipient_user_id=$2 AND event_key='interview.scheduled'`, [T.id, w.users['rp-rec']]);
    expect(n.rowCount).toBe(1);
    expect((await rec('post', '/interviews', { candidateId: c.id, roundName: 'Round 2', scheduledAt: at })).status).toBe(201);
    expect((await rec('get', `/interviews?mine=true&candidateId=${c.id}`)).body.data).toHaveLength(2);
  });
  it('an outcome needs a completed interview; cancelled ones stay cancelled', async () => {
    expect((await rec('patch', `/interviews/${ids.interview}`, { outcome: 'selected' })).status).toBe(422);
    const done = await rec('patch', `/interviews/${ids.interview}`, { status: 'completed', outcome: 'selected', feedback: 'Strong' });
    expect(done.body.data).toMatchObject({ status: 'completed', outcome: 'selected', feedback: 'Strong' });
    const again = await rec('patch', `/interviews/${ids.interview}`, { status: 'cancelled' });
    expect(again.body.data).toMatchObject({ status: 'cancelled', outcome: null });
    expect((await rec('patch', `/interviews/${ids.interview}`, { feedback: 'x' })).status).toBe(409);
    expect((await call('get', 'rp-urec', U, `/interviews?candidateId=${ids.icand}`)).body.data).toEqual([]);
  });
});

describe('targets, earnings and the dashboard numbers', () => {
  it('only a performance manager sets targets and records earnings; recruiters see their own', async () => {
    const month = istToday().slice(0, 7);
    expect((await rec('put', '/recruiter-targets', { userId: w.users['rp-rec'], month, targetClosures: 4 })).status).toBe(403);
    expect((await admin('put', '/recruiter-targets', { userId: w.users['rp-rec'], month, targetClosures: 4 })).status).toBe(200);
    expect((await admin('put', '/recruiter-targets', { userId: w.users['rp-rec'], month, targetClosures: 2 })).body.data.targetClosures).toBe(2);
    expect((await admin('put', '/recruiter-targets', { userId: w.users['rp-urec'], month, targetClosures: 2 })).status).toBe(422);   // not a member here
    const e = await admin('post', '/recruiter-earnings', { userId: w.users['rp-rec'], kind: 'incentive', amount: '2500.50', earnedOn: istToday(), title: 'Acme placement' });
    expect(e.status).toBe(201); ids.earning = e.body.data.id;
    expect((await admin('post', '/recruiter-earnings', { userId: w.users['rp-rec'], kind: 'bonus', amount: '-5', earnedOn: istToday(), title: 'x' })).status).toBe(422);
    expect((await rec('post', '/recruiter-earnings', { userId: w.users['rp-rec'], kind: 'bonus', amount: '5', earnedOn: istToday(), title: 'x' })).status).toBe(403);
    expect((await rec('get', '/recruiter-earnings')).body.data).toHaveLength(1);
    expect((await rec2('get', '/recruiter-earnings')).body.data).toEqual([]);
    expect((await rec2('get', `/recruiter-earnings?userId=${w.users['rp-rec']}`)).status).toBe(403);
  });
  it('performance: closures in the period, pending now, target and earnings', async () => {
    const p = (await rec('get', '/recruiter-performance?period=month')).body.data;
    expect(p).toMatchObject({ userId: w.users['rp-rec'], closures: 1, target: 2, achievementPercent: 50, earnings: { incentive: '2500.50', bonus: '0.00', reward: '0.00' } });
    expect(p.pendingClosures).toBeGreaterThanOrEqual(1);   // the in-house candidate waiting at selected_offer
    expect((await rec('get', '/recruiter-performance?period=year')).body.data.months).toHaveLength(12);
    expect((await rec2('get', `/recruiter-performance?userId=${w.users['rp-rec']}`)).status).toBe(403);
    expect((await admin('get', `/recruiter-performance?userId=${w.users['rp-rec']}`)).body.data.closures).toBe(1);
    expect((await admin('post', `/recruiter-earnings/${ids.earning}/void`, { reason: 'entered twice' })).body.data.status).toBe('void');
    expect((await rec('get', '/recruiter-performance')).body.data.earnings.incentive).toBe('0.00');
  });
  it('the recruiter activity report shows a recruiter only their own row', async () => {
    const mine = (await rec('get', '/reports/recruiter_activity')).body.data.rows;
    expect(mine).toHaveLength(1); expect(mine[0]).toMatchObject({ closures: 1 });
    expect((await admin('get', '/reports/recruiter_activity')).body.data.rows.length).toBeGreaterThanOrEqual(2);
  });
});

describe('my tasks', () => {
  it('combines own to-dos, follow-ups and upcoming interviews; other people cannot touch my to-dos', async () => {
    const t = await rec('post', '/me/tasks', { title: 'Send JD to Acme', priority: 'high' });
    expect(t.status).toBe(201);
    const items = (await rec('get', '/me/tasks')).body.data as Array<{ source: string; id: string }>;
    expect(new Set(items.map((i) => i.source))).toEqual(new Set(['task', 'follow_up', 'interview']));
    expect((await rec2('post', `/me/tasks/${t.body.data.id}/complete`)).status).toBe(404);
    expect((await rec('post', `/me/tasks/${t.body.data.id}/complete`)).status).toBe(204);
    expect((await rec('get', '/me/tasks?show=done')).body.data.some((i: { id: string }) => i.id === t.body.data.id)).toBe(true);
    expect((await rec2('delete', `/me/tasks/${t.body.data.id}`)).status).toBe(404);
  });
});

describe('profile: assets, education, previous employment, documents, password', () => {
  it('HR issues an asset; only the holder confirms it; HR takes it back', async () => {
    expect((await call('post', 'rp-rec', T, `/employees/${ids.emp}/assets`, { assetType: 'laptop', issuedOn: '2024-02-01' })).status).toBe(403);
    const a = await call('post', 'rp-hr', T, `/employees/${ids.emp}/assets`, { assetType: 'laptop', serialNumber: 'SN-1', issuedOn: '2024-02-01' });
    expect(a.status).toBe(201); ids.asset = a.body.data.id;
    expect((await call('post', 'rp-hr', T, `/assets/${ids.asset}/acknowledge`)).status).toBe(404);
    const ok = await call('post', 'rp-emp', T, `/assets/${ids.asset}/acknowledge`);
    expect(ok.status).toBe(200); expect(ok.body.data.acknowledgedAt).toBeTruthy();
    expect((await call('get', 'rp-emp', T, `/employees/${ids.emp}/assets`)).body.data).toHaveLength(1);
    expect((await call('get', 'rp-emp', T, `/employees/${ids.recEmp}/assets`)).status).toBe(403);
    expect((await call('post', 'rp-hr', T, `/assets/${ids.asset}/return`, { returnedOn: '2024-01-01' })).status).toBe(422);
    expect((await call('post', 'rp-hr', T, `/assets/${ids.asset}/return`, { returnedOn: '2025-01-01', conditionOnReturn: 'good' })).body.data.returnedOn).toBe('2025-01-01');
  });
  it('an employee adds their own education and work history, not someone else’s', async () => {
    const e = await call('post', 'rp-emp', T, `/employees/${ids.emp}/education`, { level: 'class_10', qualification: 'SSC', institution: 'City School', yearOfPassing: 2010 });
    expect(e.status).toBe(201);
    expect((await call('post', 'rp-emp', T, `/employees/${ids.recEmp}/education`, { level: 'class_10', qualification: 'x', institution: 'y' })).status).toBe(403);
    const j = await call('post', 'rp-emp', T, `/employees/${ids.emp}/previous-employment`, { employerName: 'Old Co', fromDate: '2018-01-01', toDate: '2023-06-30' });
    expect(j.status).toBe(201);
    expect((await call('post', 'rp-emp', T, `/employees/${ids.emp}/previous-employment`, { employerName: 'Later Co', fromDate: '2025-01-01', toDate: '2025-06-30' })).status).toBe(422);   // after joining
    expect((await call('delete', 'rp-emp', T, `/education/${e.body.data.id}`)).status).toBe(204);
  });
  it('an employee may upload their own papers but not an offer letter', async () => {
    const doc = { filename: 'cheque.png', contentType: 'image/png', sizeBytes: 10, sha256: 'a'.repeat(64) };
    expect((await call('post', 'rp-emp', T, `/employees/${ids.emp}/documents`, { ...doc, documentType: 'cancelled_cheque' })).status).toBe(201);
    expect((await call('post', 'rp-emp', T, `/employees/${ids.emp}/documents`, { ...doc, documentType: 'offer_letter' })).status).toBe(403);
    expect((await call('post', 'rp-emp', T, `/employees/${ids.recEmp}/documents`, { ...doc, documentType: 'id_proof' })).status).toBe(403);
    expect((await call('post', 'rp-emp', T, `/employees/${ids.emp}/documents`, { ...doc, documentType: 'photo', contentType: 'application/pdf', filename: 'p.pdf' })).status).toBe(422);
  });
  it('parents’ details go through HR and can be requested by the employee', async () => {
    expect((await call('put', 'rp-hr', T, `/employees/${ids.emp}/personal`, { fatherName: 'Ramesh', motherPhone: '+91 98200 11111' })).status).toBe(200);
    const p = (await call('get', 'rp-emp', T, `/employees/${ids.emp}/personal`)).body.data;
    expect(p).toMatchObject({ fatherName: 'Ramesh', motherPhone: '+919820011111' });
    expect((await call('post', 'rp-emp', T, '/profile-changes', { changes: { motherName: 'Sunita' } })).status).toBe(201);
  });
  it('professional details read for yourself with names filled in', async () => {
    const r = await call('get', 'rp-emp', T, `/employees/${ids.emp}/professional`);
    expect(r.status).toBe(200); expect(r.body.data).toMatchObject({ employeeId: ids.emp, branch: 'Branch 1' });
    expect((await call('get', 'rp-emp', T, `/employees/${ids.recEmp}/professional`)).status).toBe(403);
  });
  it('a work-account user cannot use the password change', async () => {
    const r = await call('post', 'rp-emp', T, '/auth/password/change', { currentPassword: 'x', newPassword: 'Another-1234' });
    expect(r.status).toBe(409);
  });
});
