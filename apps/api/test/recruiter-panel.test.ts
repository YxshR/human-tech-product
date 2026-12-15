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
const csv = async (sub: string, t: Tenant, path: string, text: string) => w.h.http().post(path).set(await w.as(sub, t, { mfa: true })).set('Content-Type', 'text/csv').send(text);
const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

beforeAll(async () => {
  w = await createWorld();
  T = await w.tenant('rp-a', 'rpa-root'); U = await w.tenant('rp-b', 'rpb-root');
  await w.member(T, 'rpa-root-boot', 'rp-rec', ['recruiter']);
  await w.member(T, 'rpa-root-boot', 'rp-rec2', ['recruiter']);
  await w.member(T, 'rpa-root-boot', 'rp-hr', ['hr_admin']);
  await w.member(T, 'rpa-root-boot', 'rp-mgr', ['department_manager']);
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

describe('employee panel: the calling sheet', () => {
  it('one entry saves skills, the first call, a note, a follow-up and custom answers', async () => {
    expect((await admin('post', '/custom-fields', { entityType: 'candidate', internalKey: 'visa', label: 'Visa', valueType: 'single_select', options: ['H1B', 'None'] })).status).toBe(201);
    const at = new Date(Date.now() - 3_600_000).toISOString();
    const r = await cand({ clientId: ids.client, skills: ['Java', 'Java', 'SQL'], qualification: 'B.Tech', callStatus: 'interested', note: 'Wants remote', nextFollowUpAt: at, custom: { visa: 'H1B' } });
    expect(r.status).toBe(201); ids.sheet = r.body.data.id;
    expect(r.body.data).toMatchObject({ skills: ['Java', 'SQL'], qualification: 'B.Tech', callStatus: 'interested', stage: 'lead_new' });
    expect(r.body.data.lastCalledAt).toBeTruthy(); expect(Date.parse(r.body.data.nextFollowUpAt)).toBe(Date.parse(at));
    const acts = (await rec('get', `/candidates/${ids.sheet}/activities`)).body.data as Array<{ type: string; body: string }>;
    expect(acts.map((x) => x.type).sort()).toEqual(['call', 'follow_up']);
    expect(acts.find((x) => x.type === 'call')!.body).toBe('Call: interested. Wants remote');
    const listed = (await rec('get', '/candidates?q=B.Tech&withCustom=true')).body.data;
    expect(listed).toEqual([]);   // qualification is not searched; skills are
    const bySkill = (await rec('get', '/candidates?q=sql&withCustom=true')).body.data;
    expect(bySkill).toHaveLength(1); expect(bySkill[0].custom).toEqual({ visa: 'H1B' });
    expect((await cand({ custom: { visa: 'Green card' } })).status).toBe(422);
    expect((await cand({ custom: { nope: 'x' } })).status).toBe(422);
    expect((await cand({ callStatus: 'call_back' })).status).toBe(422);   // a call-back needs its time
  });
  it('filters by day, client and overdue follow-up', async () => {
    const day = istToday();
    // Filtering by date is the admin's: a recruiter has no permission to see dates, so the API refuses it.
    expect((await rec('get', `/candidates?mine=true&calledFrom=${day}`)).status).toBe(403);
    expect((await rec('get', `/candidates?recruiterUserId=${w.users['rp-rec2']}`)).status).toBe(403);
    expect((await rec('get', `/candidates?recruiterUserId=${w.users['rp-rec']}`)).status).toBe(200);   // their own list is open
    const idsOf = async (q: string) => ((await admin('get', `/candidates?limit=100&${q}`)).body.data as Array<{ id: string }>).map((x) => x.id);
    expect(await idsOf(`calledFrom=${day}&calledTo=${day}`)).toContain(ids.sheet);
    expect(await idsOf('calledFrom=2000-01-01&calledTo=2000-01-02')).toEqual([]);
    expect((await admin('get', `/candidates?calledFrom=${day}&calledTo=2000-01-01`)).status).toBe(422);
    expect(await idsOf('followUp=overdue')).toContain(ids.sheet);
    expect(await idsOf(`clientId=${ids.client}`)).toContain(ids.sheet);
    const s = (await rec('get', '/candidates/suggestions')).body.data;
    expect(s.clients[0]).toMatchObject({ id: ids.client, name: 'Acme' });
    expect((await rec2('get', '/candidates/suggestions')).body.data.clients).toEqual([]);
  });
  it('an administrator shapes the sheet; a recruiter cannot, and required fields are enforced', async () => {
    const before = (await rec('get', '/candidate-fields')).body.data as Array<{ key: string; label: string; visible: boolean; required: boolean }>;
    expect(before.find((f) => f.key === 'roleTitle')).toMatchObject({ label: 'Profile / role', visible: true, required: false });
    expect(before.some((f) => f.key === 'cf:visa')).toBe(true);
    expect((await rec('put', '/candidate-fields/roleTitle', { label: 'Position' })).status).toBe(403);
    const after = (await admin('put', '/candidate-fields/roleTitle', { label: 'Position', required: true })).body.data as Array<{ key: string; label: string; defaultLabel: string; required: boolean }>;
    expect(after.find((f) => f.key === 'roleTitle')).toMatchObject({ label: 'Position', defaultLabel: 'Profile / role', required: true });
    const missing = await cand();
    expect(missing.status).toBe(422); expect(missing.body.error.message).toContain('Position');
    expect((await cand({ roleTitle: 'Java developer' })).status).toBe(201);
    expect((await admin('put', '/candidate-fields/firstName', { visible: false })).status).toBe(422);
    expect((await admin('put', '/candidate-fields/nope', { visible: false })).status).toBe(404);
    expect((await admin('put', '/candidate-fields/cf:visa', { label: 'Work visa' })).status).toBe(422);
    const hidden = (await admin('put', '/candidate-fields/cf:visa', { visible: false, position: 5 })).body.data as Array<{ key: string; visible: boolean }>;
    expect(hidden[0]).toMatchObject({ key: 'cf:visa', visible: false });
    // Hiding loses nothing: the value is still on the candidate.
    expect((await rec('get', '/candidates?q=sql&withCustom=true')).body.data[0].custom).toEqual({ visa: 'H1B' });
    expect((await admin('put', '/candidate-fields/phone', { visible: false })).status).toBe(200);
    expect((await admin('put', '/candidate-fields/email', { visible: false })).status).toBe(422);
    await admin('put', '/candidate-fields/phone', { visible: true });
    // Back to the built-in label and optional, so later entries are not held up.
    const reset = (await admin('put', '/candidate-fields/roleTitle', { label: null, required: false })).body.data as Array<{ key: string; label: string; required: boolean }>;
    expect(reset.find((f) => f.key === 'roleTitle')).toMatchObject({ label: 'Profile / role', required: false });
    expect((await call('get', 'rp-urec', U, '/candidate-fields')).body.data.some((f: { key: string }) => f.key === 'cf:visa')).toBe(false);
  });
});

describe('employee panel: the earnings ledger', () => {
  const body = () => ({ userId: w.users['rp-rec'], kind: 'incentive', amount: '1000.00', earnedOn: istToday(), title: 'Acme joining' });
  it('an incentive for a placement waits for its eligibility date, then approval, then payment', async () => {
    expect((await admin('post', '/recruiter-earnings', { ...body(), candidateId: ids.sheet })).status).toBe(422);          // has not joined
    expect((await admin('post', '/recruiter-earnings', { ...body(), userId: w.users['rp-rec2'], candidateId: ids.cand })).status).toBe(422);   // someone else's placement
    const e = await admin('post', '/recruiter-earnings', { ...body(), candidateId: ids.cand });
    expect(e.status).toBe(201); ids.ledger = e.body.data.id;
    const due = new Date(Date.parse(`${istToday()}T00:00:00Z`) + 90 * 86_400_000).toISOString().slice(0, 10);
    expect(e.body.data).toMatchObject({ status: 'pending', eligibleOn: due, candidateId: ids.cand, paidOn: null });
    expect((await admin('post', '/recruiter-earnings', { ...body(), candidateId: ids.cand })).status).toBe(409);            // once per placement
    // Pending money is never shown as earned.
    const p = (await rec('get', '/recruiter-performance')).body.data;
    expect(p.earnings.incentive).toBe('0.00');
    expect(p.earningsByStatus.find((r: { kind: string }) => r.kind === 'incentive')).toMatchObject({ pending: '1000.00', eligible: '0.00', approved: '0.00', paid: '0.00' });
    expect(p).toMatchObject({ target: 2, closures: 1, remaining: 1 });
    expect((await rec('get', '/placements?mine=true')).body.data[0]).toMatchObject({ finalStatus: 'joined', incentiveStatus: 'pending', incentiveEligibleOn: due });
    expect((await admin('post', `/recruiter-earnings/${ids.ledger}/approve`)).status).toBe(409);                              // not eligible yet
    await w.admin.query(`UPDATE recruiter_earnings SET eligible_on = current_date - 1 WHERE id=$1`, [ids.ledger]);
    expect((await rec('get', '/recruiter-earnings')).body.data.find((x: { id: string }) => x.id === ids.ledger).status).toBe('eligible');
    expect((await rec('post', `/recruiter-earnings/${ids.ledger}/approve`)).status).toBe(403);
    expect((await admin('post', `/recruiter-earnings/${ids.ledger}/pay`, { paidOn: istToday() })).status).toBe(409);         // approve first
    expect((await admin('post', `/recruiter-earnings/${ids.ledger}/approve`)).body.data.status).toBe('approved');
    expect((await rec('get', '/recruiter-performance')).body.data.earnings.incentive).toBe('1000.00');
    expect((await admin('post', `/recruiter-earnings/${ids.ledger}/pay`, { paidOn: '2999-01-01' })).status).toBe(422);
    const paid = await admin('post', `/recruiter-earnings/${ids.ledger}/pay`, { paidOn: istToday() });
    expect(paid.body.data).toMatchObject({ status: 'paid', paidOn: istToday() });
    expect((await rec('get', '/recruiter-performance')).body.data.earningsByStatus.find((r: { kind: string }) => r.kind === 'incentive')).toMatchObject({ approved: '0.00', paid: '1000.00' });
  });
  it('an entry with a later date is pending; one with no waiting period is approved at once', async () => {
    const later = await admin('post', '/recruiter-earnings', { ...body(), kind: 'bonus', eligibleOn: '2999-01-01' });
    expect(later.body.data).toMatchObject({ status: 'pending', eligibleOn: '2999-01-01' });
    const now = await admin('post', '/recruiter-earnings', { ...body(), kind: 'reward' });
    expect(now.body.data).toMatchObject({ status: 'approved', eligibleOn: null });
    expect((await admin('post', `/recruiter-earnings/${later.body.data.id}/void`, { reason: 'test' })).body.data.status).toBe('void');
  });
});

describe('employee panel: my report', () => {
  it('counts my own calls, interested calls, interviews and placements', async () => {
    const r = (await rec('get', '/recruiter-report?period=month')).body.data;
    expect(r.months).toHaveLength(1);
    expect(r.totals.calls).toBeGreaterThanOrEqual(3); expect(r.totals.interested).toBeGreaterThanOrEqual(2);
    expect(r.totals).toMatchObject({ placements: 1, target: 2, achievementPercent: 50 });
    expect(r.today.calls).toBe(r.totals.calls); expect(r.today.followUpsOverdue).toBeGreaterThanOrEqual(1);
    expect((await rec('get', '/recruiter-report?period=year')).body.data.months).toHaveLength(12);
    expect((await rec2('get', '/recruiter-report')).body.data.totals).toMatchObject({ calls: 0, placements: 0 });
    expect((await rec2('get', `/recruiter-report?userId=${w.users['rp-rec']}`)).status).toBe(403);
  });
});

describe('employee panel: tasks given by someone else', () => {
  it('a manager gives a task; the person is told, can finish it but not delete it; the giver is told and can cancel an open one with a reason', async () => {
    const emp = w.users['rp-emp']!;
    expect((await rec('post', '/tasks/assigned', { userId: emp, title: 'x' })).status).toBe(403);   // a recruiter cannot give tasks
    expect((await call('get', 'rp-emp', T, '/tasks/assigned')).status).toBe(403);
    expect((await call('post', 'rp-hr', T, '/tasks/assigned', { userId: w.users['rp-urec'], title: 'x' })).status).toBe(422);   // not a member here
    expect((await call('post', 'rp-hr', T, '/tasks/assigned', { userId: w.users['rp-hr'], title: 'x' })).status).toBe(422);     // not to yourself
    expect((await call('get', 'rp-hr', T, '/tasks/assignees')).body.data.some((p: { userId: string; name: string }) => p.userId === emp && p.name === 'Esha')).toBe(true);
    const t = await call('post', 'rp-hr', T, '/tasks/assigned', { userId: emp, title: 'Submit your PAN card', notes: 'Upload it under Documents', dueAt: new Date(Date.now() + 86_400_000).toISOString(), priority: 'high' });
    expect(t.status).toBe(201); expect(t.body.data).toMatchObject({ userId: emp, assigneeName: 'Esha', status: 'open', priority: 'high' });
    const id = t.body.data.id as string;
    const mine = (await call('get', 'rp-emp', T, '/me/tasks')).body.data.find((i: { id: string }) => i.id === id);
    expect(mine).toMatchObject({ source: 'task', title: 'Submit your PAN card', completable: true, done: false }); expect(mine.assignedBy).toBeTruthy();
    expect((await call('get', 'rp-emp', T, '/me/notifications')).body.data.some((n: { eventKey: string; data: { taskId?: string } }) => n.eventKey === 'task.assigned' && n.data.taskId === id)).toBe(true);
    expect((await call('delete', 'rp-emp', T, `/me/tasks/${id}`)).status).toBe(409);
    expect((await rec('post', `/me/tasks/${id}/complete`)).status).toBe(404);   // somebody else's task
    expect((await call('post', 'rp-emp', T, `/me/tasks/${id}/complete`)).status).toBe(204);
    expect((await call('get', 'rp-hr', T, '/tasks/assigned')).body.data.find((r: { id: string }) => r.id === id)).toMatchObject({ status: 'done' });
    expect((await call('get', 'rp-hr', T, '/me/notifications')).body.data.some((n: { eventKey: string }) => n.eventKey === 'task.completed')).toBe(true);
    expect((await call('post', 'rp-hr', T, `/tasks/assigned/${id}/cancel`, { reason: 'Not needed' })).status).toBe(409);   // a finished task stays
    const open = (await call('post', 'rp-hr', T, '/tasks/assigned', { userId: emp, title: 'Second' })).body.data.id as string;
    expect((await call('post', 'rp-mgr', T, `/tasks/assigned/${open}/cancel`, { reason: 'Not mine' })).status).toBe(404);   // another manager cannot touch it
    expect((await call('post', 'rp-hr', T, `/tasks/assigned/${open}/cancel`, {})).status).toBe(422);   // a reason is needed
    const gone = await call('post', 'rp-hr', T, `/tasks/assigned/${open}/cancel`, { reason: 'Already handled' });
    expect(gone.status).toBe(200); expect(gone.body.data).toMatchObject({ status: 'cancelled', cancelReason: 'Already handled' });
    expect((await call('get', 'rp-emp', T, '/me/tasks')).body.data.some((i: { id: string }) => i.id === open)).toBe(false);
    expect((await call('get', 'rp-emp', T, '/me/notifications')).body.data.some((n: { eventKey: string; data: { taskId?: string } }) => n.eventKey === 'task.cancelled' && n.data.taskId === open)).toBe(true);
    // It is kept on record, not deleted.
    expect((await call('get', 'rp-hr', T, '/tasks/assigned?status=cancelled')).body.data.some((r: { id: string }) => r.id === open)).toBe(true);
    expect((await call('post', 'rp-hr', T, `/tasks/assigned/${open}/cancel`, { reason: 'Again' })).status).toBe(409);
    expect((await call('get', 'rp-urec', U, '/me/tasks')).body.data.some((i: { id: string }) => i.id === id)).toBe(false);   // another company never sees it
  });
});

describe('who can give tasks to whom', () => {
  type Rule = { roleKey: string; reach: string; upTo: string; custom: boolean; locked: boolean; level: number };
  const rules = async (sub: string) => (await call('get', sub, T, '/tasks/rules')).body.data as Rule[];
  it('each role starts with a sensible rule, and only a company administrator changes it', async () => {
    const start = await rules('rp-hr');
    expect(start.find((r) => r.roleKey === 'company_admin')).toMatchObject({ reach: 'everyone', upTo: 'anyone', locked: true, level: 4 });
    expect(start.find((r) => r.roleKey === 'hr_admin')).toMatchObject({ reach: 'everyone', upTo: 'same_or_below', custom: false, level: 3 });
    expect(start.find((r) => r.roleKey === 'store_manager')).toMatchObject({ reach: 'branch', upTo: 'below', level: 2 });
    expect(start.find((r) => r.roleKey === 'department_manager')).toMatchObject({ reach: 'team', upTo: 'below', level: 2 });
    expect(start.some((r) => r.roleKey === 'employee')).toBe(false);   // cannot give tasks at all
    expect((await rec('get', '/tasks/rules')).status).toBe(403);
    expect((await call('put', 'rp-hr', T, '/tasks/rules/department_manager', { reach: 'everyone', upTo: 'below' })).status).toBe(403);
    expect((await admin('put', '/tasks/rules/company_admin', { reach: 'team', upTo: 'below' })).status).toBe(409);
    expect((await admin('put', '/tasks/rules/employee', { reach: 'team', upTo: 'below' })).status).toBe(404);
    expect((await admin('put', '/tasks/rules/hr_admin', { reach: 'planet', upTo: 'below' })).status).toBe(422);
  });
  it('HR reaches everyone up to its own level; a company administrator can widen that', async () => {
    const root = w.users['rpa-root']!;
    const list = (await call('get', 'rp-hr', T, '/tasks/assignees')).body.data as Array<{ userId: string; level: number }>;
    expect(list.some((p) => p.userId === root)).toBe(false);
    expect(list.find((p) => p.userId === w.users['rp-mgr'])).toMatchObject({ level: 2 });
    expect((await call('post', 'rp-hr', T, '/tasks/assigned', { userId: root, title: 'Sign the policy' })).status).toBe(422);
    expect((await admin('post', '/tasks/assigned', { userId: w.users['rp-hr'], title: 'Chase pending documents' })).status).toBe(201);   // an administrator gives to anyone
    const set = await admin('put', '/tasks/rules/hr_admin', { reach: 'everyone', upTo: 'anyone' });
    expect(set.status).toBe(200); expect((set.body.data as Rule[]).find((r) => r.roleKey === 'hr_admin')).toMatchObject({ upTo: 'anyone', custom: true });
    expect((await call('post', 'rp-hr', T, '/tasks/assigned', { userId: root, title: 'Sign the policy' })).status).toBe(201);
    await admin('put', '/tasks/rules/hr_admin', { reach: 'everyone', upTo: 'same_or_below' });
  });
  it('a department manager reaches only their own team until the company says otherwise, and never someone above them', async () => {
    const emp = w.users['rp-emp']!;
    expect((await call('get', 'rp-mgr', T, '/tasks/assignees')).body.data).toEqual([]);   // this manager has no team here
    expect((await call('post', 'rp-mgr', T, '/tasks/assigned', { userId: emp, title: 'x' })).status).toBe(422);
    expect((await admin('put', '/tasks/rules/department_manager', { reach: 'everyone', upTo: 'below' })).status).toBe(200);
    const list = (await call('get', 'rp-mgr', T, '/tasks/assignees')).body.data as Array<{ userId: string }>;
    expect(list.some((p) => p.userId === emp)).toBe(true);
    expect(list.some((p) => p.userId === w.users['rp-hr'])).toBe(false);
    expect((await call('post', 'rp-mgr', T, '/tasks/assigned', { userId: w.users['rp-hr'], title: 'x' })).status).toBe(422);
    expect((await admin('put', '/tasks/rules/department_manager', { reach: 'none', upTo: 'below' })).status).toBe(200);
    expect((await call('post', 'rp-mgr', T, '/tasks/assigned', { userId: emp, title: 'x' })).status).toBe(422);
    await admin('put', '/tasks/rules/department_manager', { reach: 'everyone', upTo: 'below' });   // the tests below give tasks as this manager
  });
});

describe('employee panel: correcting a call time and recording consent', () => {
  it('only an authorised person corrects when a call happened, with a reason, never into the future', async () => {
    const c = (await cand({ callStatus: 'interested' })).body.data;
    const act = ((await rec('get', `/candidates/${c.id}/activities`)).body.data as Array<{ id: string; type: string; timeCorrected: boolean }>).find((x) => x.type === 'call')!;
    expect(act.timeCorrected).toBe(false);
    const at = new Date(Date.now() - 2 * 3_600_000).toISOString();
    expect((await rec('post', `/candidate-activities/${act.id}/correct-time`, { at, reason: 'Logged late' })).status).toBe(403);
    expect((await admin('post', `/candidate-activities/${act.id}/correct-time`, { at })).status).toBe(422);
    expect((await admin('post', `/candidate-activities/${act.id}/correct-time`, { at: new Date(Date.now() + 3_600_000).toISOString(), reason: 'x' })).status).toBe(422);
    const done = await admin('post', `/candidate-activities/${act.id}/correct-time`, { at, reason: 'Logged two hours late' });
    expect(done.status).toBe(200); expect(done.body.data).toMatchObject({ timeCorrected: true }); expect(Date.parse(done.body.data.createdAt)).toBe(Date.parse(at));
    expect(Date.parse((await rec('get', `/candidates/${c.id}`)).body.data.lastCalledAt)).toBe(Date.parse(at));
  });
  it('the company writes its own notice; a recruiter records that the candidate agreed', async () => {
    expect((await rec('get', '/privacy-notices')).body.data).toEqual({ candidateNotice: null, documentNotice: null });
    expect((await rec('put', '/privacy-notices', { candidateNotice: 'x' })).status).toBe(403);
    const set = await admin('put', '/privacy-notices', { candidateNotice: 'We keep your details to consider you for jobs.' });
    expect(set.body.data).toEqual({ candidateNotice: 'We keep your details to consider you for jobs.', documentNotice: null });
    expect((await admin('put', '/privacy-notices', { documentNotice: 'Kept for payroll and compliance.' })).body.data.candidateNotice).toBe('We keep your details to consider you for jobs.');
    expect((await cand({ consentGiven: true })).body.data.consentAt).toBeTruthy();
    const later = (await cand()).body.data;
    expect(later.consentAt).toBeNull();
    const first = (await rec('post', `/candidates/${later.id}/consent`)).body.data.consentAt as string;
    expect(first).toBeTruthy();
    expect((await rec('post', `/candidates/${later.id}/consent`)).body.data.consentAt).toBe(first);   // recorded once
    expect((await admin('put', '/privacy-notices', { candidateNotice: null, documentNotice: null })).body.data).toEqual({ candidateNotice: null, documentNotice: null });
  });
});

describe('admin panel: managing tasks', () => {
  it('the person starts a task and finishes it with a note; the giver edits and reassigns; HR sees everyone’s', async () => {
    const emp = w.users['rp-emp']!; const other = w.users['rp-rec2']!;
    const id = (await call('post', 'rp-mgr', T, '/tasks/assigned', { userId: emp, title: 'Collect documents', candidateId: ids.cand })).body.data.id as string;
    expect((await call('post', 'rp-mgr', T, '/tasks/assigned', { userId: emp, title: 'x', candidateId: '00000000-0000-4000-8000-000000000000' })).status).toBe(422);
    expect((await rec('post', `/me/tasks/${id}/start`)).status).toBe(404);   // not their task
    expect((await call('post', 'rp-emp', T, `/me/tasks/${id}/start`)).status).toBe(204);
    expect((await call('get', 'rp-emp', T, '/me/tasks')).body.data.find((i: { id: string }) => i.id === id)).toMatchObject({ inProgress: true });
    expect((await call('get', 'rp-mgr', T, '/tasks/assigned')).body.data.find((r: { id: string }) => r.id === id)).toMatchObject({ status: 'in_progress', candidateId: ids.cand });
    // A manager sees only what they gave; HR may ask for the whole company's.
    expect((await call('get', 'rp-mgr', T, '/tasks/assigned?scope=all')).status).toBe(403);
    expect((await call('get', 'rp-hr', T, '/tasks/assigned')).body.data.some((r: { id: string }) => r.id === id)).toBe(false);
    expect((await call('get', 'rp-hr', T, '/tasks/assigned?scope=all')).body.data.some((r: { id: string }) => r.id === id)).toBe(true);
    // Edit: a new date tells the person; a new person moves it and resets "in progress".
    const due = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect((await call('patch', 'rp-mgr', T, `/tasks/assigned/${id}`, {})).status).toBe(422);
    expect((await call('patch', 'rp-mgr', T, `/tasks/assigned/${id}`, { dueAt: due, priority: 'high' })).body.data).toMatchObject({ priority: 'high', status: 'in_progress' });
    expect((await call('get', 'rp-emp', T, '/me/notifications')).body.data.some((n: { eventKey: string; data: { taskId?: string } }) => n.eventKey === 'task.changed' && n.data.taskId === id)).toBe(true);
    expect((await call('patch', 'rp-mgr', T, `/tasks/assigned/${id}`, { userId: w.users['rp-mgr'] })).status).toBe(422);   // not to yourself
    const moved = await call('patch', 'rp-hr', T, `/tasks/assigned/${id}`, { userId: other });   // HR manages every task
    expect(moved.status).toBe(200); expect(moved.body.data).toMatchObject({ userId: other, status: 'open' });
    expect((await call('get', 'rp-emp', T, '/me/tasks')).body.data.some((i: { id: string }) => i.id === id)).toBe(false);
    expect((await rec2('get', '/me/tasks')).body.data.some((i: { id: string }) => i.id === id)).toBe(true);
    expect((await rec2('post', `/me/tasks/${id}/complete`, { note: 'All four papers collected' })).status).toBe(204);
    expect((await call('get', 'rp-mgr', T, '/tasks/assigned')).body.data.find((r: { id: string }) => r.id === id)).toMatchObject({ status: 'done', completionNote: 'All four papers collected' });
    expect((await call('patch', 'rp-mgr', T, `/tasks/assigned/${id}`, { title: 'Too late' })).status).toBe(409);
  });
});

describe('admin panel: custom fields, table columns and required fields', () => {
  it('a field’s kind changes only when saved answers keep their meaning', async () => {
    const make = async (internalKey: string, valueType: string, extra: object = {}) => (await admin('post', '/custom-fields', { entityType: 'candidate', internalKey, label: internalKey, valueType, ...extra })).body.data.id as string;
    const free = await make('adm_free', 'number');
    expect((await admin('patch', `/custom-fields/${free}`, { valueType: 'short_text', label: 'Free text' })).body.data).toMatchObject({ valueType: 'short_text', label: 'Free text' });   // nobody has answered yet
    const pick = await make('adm_pick', 'single_select', { options: ['A', 'B'] });
    const num = await make('adm_num', 'number');
    const c = (await cand({ custom: { adm_pick: 'A', adm_num: 7 } })).body.data;
    expect((await admin('patch', `/custom-fields/${num}`, { valueType: 'date' })).status).toBe(409);   // 7 is not a date
    expect((await admin('patch', `/custom-fields/${pick}`, { valueType: 'number' })).status).toBe(409);
    expect((await admin('patch', `/custom-fields/${pick}`, { valueType: 'multi_select' })).body.data).toMatchObject({ valueType: 'multi_select', options: ['A', 'B'] });
    expect((await rec('get', `/candidates?q=${encodeURIComponent(c.candidateCode)}&withCustom=true`)).body.data[0].custom).toMatchObject({ adm_pick: ['A'], adm_num: 7 });
    expect((await rec('patch', `/custom-fields/${free}`, { label: 'x' })).status).toBe(403);
  });
  it('an administrator chooses the columns of the calling table and of My candidates', async () => {
    const start = (await rec('get', '/candidate-fields')).body.data as Array<{ key: string; inTable: boolean; inPipeline: boolean; column: boolean }>;
    expect(start.find((f) => f.key === 'phone')).toMatchObject({ inTable: true, inPipeline: false, column: true });
    expect(start.find((f) => f.key === 'clientId')).toMatchObject({ inTable: false, inPipeline: true });
    expect(start.find((f) => f.key === 'note')).toMatchObject({ inTable: false, inPipeline: false, column: false });
    expect((await rec('put', '/candidate-fields/city', { inTable: true })).status).toBe(403);
    expect((await admin('put', '/candidate-fields/note', { inTable: true })).status).toBe(422);
    const after = (await admin('put', '/candidate-fields/city', { inTable: true, inPipeline: true })).body.data as Array<{ key: string; inTable: boolean; inPipeline: boolean }>;
    expect(after.find((f) => f.key === 'city')).toMatchObject({ inTable: true, inPipeline: true });
    // A hidden field is in no table, and comes back as it was when shown again.
    const hidden = (await admin('put', '/candidate-fields/city', { visible: false })).body.data as Array<{ key: string; inTable: boolean }>;
    expect(hidden.find((f) => f.key === 'city')).toMatchObject({ inTable: false });
    await admin('put', '/candidate-fields/city', { visible: true, inTable: false, inPipeline: false });
    // Another company keeps its own columns: Location is in its calling table by default, untouched by the changes above.
    expect((await call('get', 'rp-urec', U, '/candidate-fields')).body.data.find((f: { key: string }) => f.key === 'city')).toMatchObject({ inTable: true, inPipeline: false });
  });
  it('a required field cannot be emptied on a later edit', async () => {
    await admin('put', '/candidate-fields/skills', { required: true });
    expect((await cand()).status).toBe(422);
    const c = (await cand({ skills: ['Java'] })).body.data;
    const empty = await rec('patch', `/candidates/${c.id}`, { skills: [], version: c.version });
    expect(empty.status).toBe(422); expect(empty.body.error.message).toContain('Skills');
    const ok = await rec('patch', `/candidates/${c.id}`, { skills: ['Go'], version: c.version });
    expect(ok.status).toBe(200);
    await admin('put', '/candidate-fields/skills', { required: false });
    expect((await rec('patch', `/candidates/${c.id}`, { skills: [], version: ok.body.data.version })).status).toBe(200);
  });
});

describe('admin panel: required fields and saved filters', () => {
  it('a file import must fill in what the company requires', async () => {
    await admin('put', '/candidate-fields/city', { required: true, label: 'Location now' });
    const r = await csv('rp-rec', T, '/imports/candidates', 'first_name,phone,city\nImp One,+919811100001,Pune\nImp Two,+919811100002,\n');
    expect(r.body.data).toMatchObject({ totalRows: 2, acceptedRows: 1, rejectedRows: 1 });
    expect(r.body.data.errors[0].messages[0]).toBe('city: Location now is required');
    // A file without the column at all cannot satisfy it either.
    const none = await csv('rp-rec', T, '/imports/candidates', 'first_name,phone\nImp Three,+919811100003\n');
    expect(none.body.data).toMatchObject({ acceptedRows: 0, rejectedRows: 1 });
    await admin('put', '/candidate-fields/city', { required: false, label: null });
    expect((await csv('rp-rec', T, '/imports/candidates', 'first_name,phone\nImp Four,+919811100004\n')).body.data).toMatchObject({ acceptedRows: 1, rejectedRows: 0 });
  });
  it('a recruiter saves a search of the calling sheet under a name', async () => {
    const v = await rec('post', '/views', { entityType: 'candidates', name: 'Interested, Acme', config: { filters: { callStatus: 'interested', clientId: ids.client, followUp: 'overdue', mine: false } } });
    expect(v.status).toBe(201); expect(v.body.data.config.filters).toEqual({ callStatus: 'interested', clientId: ids.client, followUp: 'overdue', mine: false });
    expect((await rec('post', '/views', { entityType: 'candidates', name: 'Bad', config: { filters: { nope: 'x' } } })).status).toBe(422);
    expect((await rec2('get', '/views?entityType=candidates')).body.data.some((x: { id: string }) => x.id === v.body.data.id)).toBe(false);   // private to its owner
    expect((await rec('delete', `/views/${v.body.data.id}`)).status).toBe(204);
  });
});

describe('admin panel: the incentive policy', () => {
  it('with the policy on, a closure records one pending incentive for the recruiter; a person still approves it', async () => {
    expect((await rec('put', '/incentive-rules', { auto: { enabled: true, amount: '2500.00', appliesTo: 'client', effectiveFrom: istToday() } })).status).toBe(403);
    expect((await admin('put', '/incentive-rules', { auto: { enabled: true, amount: '0', appliesTo: 'client', effectiveFrom: istToday() } })).status).toBe(422);
    const set = await admin('put', '/incentive-rules', { auto: { enabled: true, amount: '2500.00', appliesTo: 'client', effectiveFrom: istToday() } });
    expect(set.status).toBe(200); expect(set.body.data.auto).toEqual({ status: 'active', enabled: true, amount: '2500.00', appliesTo: 'client', effectiveFrom: istToday(), effectiveTo: null });
    const c = (await cand({ clientId: ids.client })).body.data;
    await rec('post', `/candidates/${c.id}/stage`, { stage: 'selected_offer' });
    expect((await rec('post', `/candidates/${c.id}/stage`, { stage: 'joined' })).status).toBe(200);
    const mine = ((await rec('get', '/recruiter-earnings')).body.data as Array<{ id: string; candidateId: string | null; source: string; status: string; amount: string; kind: string }>).filter((e) => e.candidateId === c.id);
    expect(mine).toEqual([expect.objectContaining({ source: 'policy', status: 'pending', amount: '2500.00', kind: 'incentive' })]);
    expect((await admin('post', `/recruiter-earnings/${mine[0]!.id}/approve`)).status).toBe(409);   // not eligible yet: nothing approves itself
    expect((await rec('get', '/me/notifications')).body.data.some((n: { eventKey: string; data: { earningId?: string } }) => n.eventKey === 'recruiter.earning_recorded' && n.data.earningId === mine[0]!.id)).toBe(true);
    // Switched off: the next closure records nothing, and the entry already made is untouched.
    await admin('put', '/incentive-rules', { auto: { enabled: false, amount: '2500.00', appliesTo: 'client', effectiveFrom: istToday() } });
    const d = (await cand({ clientId: ids.client })).body.data;
    await rec('post', `/candidates/${d.id}/stage`, { stage: 'selected_offer' });
    await rec('post', `/candidates/${d.id}/stage`, { stage: 'joined' });
    const all = (await rec('get', '/recruiter-earnings')).body.data as Array<{ candidateId: string | null }>;
    expect(all.some((e) => e.candidateId === d.id)).toBe(false); expect(all.some((e) => e.candidateId === c.id)).toBe(true);
    expect((await call('get', 'rp-urec', U, '/incentive-rules')).body.data.auto).toBeNull();
  });
  it('a policy that has ended records nothing, and its end cannot be before its start', async () => {
    const day = (n: number) => new Date(Date.parse(`${istToday()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    expect((await admin('put', '/incentive-rules', { auto: { enabled: true, amount: '2500.00', appliesTo: 'both', effectiveFrom: day(-10), effectiveTo: day(-11) } })).status).toBe(422);
    const ended = await admin('put', '/incentive-rules', { auto: { enabled: true, amount: '2500.00', appliesTo: 'both', effectiveFrom: day(-10), effectiveTo: day(-1) } });
    expect(ended.body.data.auto).toMatchObject({ enabled: true, effectiveTo: day(-1) });
    const c = (await cand({ clientId: ids.client })).body.data;
    await rec('post', `/candidates/${c.id}/stage`, { stage: 'selected_offer' });
    await rec('post', `/candidates/${c.id}/stage`, { stage: 'joined' });
    expect(((await rec('get', '/recruiter-earnings')).body.data as Array<{ candidateId: string | null }>).some((e) => e.candidateId === c.id)).toBe(false);
    await admin('put', '/incentive-rules', { auto: { enabled: false, amount: '2500.00', appliesTo: 'both', effectiveFrom: day(-10), effectiveTo: null } });
  });
});

describe('admin panel: notifications an administrator writes', () => {
  it('own wording for an automatic notification, saved messages, and a message to a role with the count shown first', async () => {
    expect((await call('get', 'rp-hr', T, '/notification-templates')).status).toBe(403);
    expect((await admin('put', '/notification-templates/events/nope.event', { title: 'x' })).status).toBe(404);
    const t = await admin('put', '/notification-templates/events/task.assigned', { title: 'HR desk: {title}', body: null });
    expect(t.status).toBe(200); expect(t.body.data).toMatchObject({ eventKey: 'task.assigned', title: 'HR desk: {title}', active: true });
    await call('post', 'rp-hr', T, '/tasks/assigned', { userId: w.users['rp-emp'], title: 'Worded task' });
    expect((await call('get', 'rp-emp', T, '/me/notifications')).body.data.some((n: { title: string }) => n.title === 'HR desk: New task: Worded task')).toBe(true);
    await admin('put', '/notification-templates/events/task.assigned', { title: 'HR desk: {title}', active: false });
    await call('post', 'rp-hr', T, '/tasks/assigned', { userId: w.users['rp-emp'], title: 'Plain task' });
    expect((await call('get', 'rp-emp', T, '/me/notifications')).body.data.some((n: { title: string }) => n.title === 'New task: Plain task')).toBe(true);

    const saved = await admin('post', '/notification-templates', { name: 'Month end', title: 'Close your calls', body: 'Update every call status by 6 pm.' });
    expect(saved.status).toBe(201); expect(saved.body.data).toMatchObject({ eventKey: null, name: 'Month end' });
    expect((await admin('get', '/notification-templates')).body.data.some((x: { id: string }) => x.id === saved.body.data.id)).toBe(true);

    expect((await admin('post', '/notifications/preview', { audience: { type: 'role', id: 'nope' } })).status).toBe(422);
    const pre = (await admin('post', '/notifications/preview', { audience: { type: 'role', id: 'recruiter' } })).body.data as { recipients: number; label: string };
    expect(pre.recipients).toBe(2);   // rp-rec and rp-rec2
    const sent = await admin('post', '/notifications/send', { title: 'Close your calls', body: 'Update every call status by 6 pm.', audience: { type: 'role', id: 'recruiter' } });
    expect(sent.status).toBe(201); expect(sent.body.data).toMatchObject({ recipientCount: 2, audienceLabel: pre.label });
    for (const who of [rec, rec2]) expect((await who('get', '/me/notifications')).body.data.some((n: { eventKey: string; title: string }) => n.eventKey === 'announcement' && n.title === 'Close your calls')).toBe(true);
    expect((await call('get', 'rp-emp', T, '/me/notifications')).body.data.some((n: { eventKey: string }) => n.eventKey === 'announcement')).toBe(false);
    expect((await call('post', 'rp-hr', T, '/notifications/send', { title: 'x', audience: { type: 'role', id: 'recruiter' } })).status).toBe(403);
    expect((await admin('post', '/notifications/send', { title: 'x', audience: { type: 'user', id: w.users['rp-urec'] } })).status).toBe(422);   // someone in another company
    expect((await admin('get', '/notifications/sent')).body.data[0]).toMatchObject({ title: 'Close your calls', recipientCount: 2 });
    expect((await admin('delete', `/notification-templates/${saved.body.data.id}`)).status).toBe(204);
  });
});

describe('admin panel: answers that use a retired choice', () => {
  it('an old answer stays as it is when the record is saved again, but cannot be newly chosen', async () => {
    const def = (await admin('post', '/custom-fields', { entityType: 'candidate', internalKey: 'adm_shift', label: 'Shift', valueType: 'single_select', options: ['Day', 'Night'] })).body.data.id as string;
    const c = (await cand({ custom: { adm_shift: 'Night' } })).body.data;
    expect((await admin('patch', `/custom-fields/${def}`, { options: ['Day', 'Rotating'] })).status).toBe(200);   // "Night" is retired
    expect((await rec('put', `/candidates/${c.id}/custom-values`, { values: { adm_shift: 'Night' } })).status).toBe(200);
    const other = (await cand()).body.data;
    expect((await rec('put', `/candidates/${other.id}/custom-values`, { values: { adm_shift: 'Night' } })).status).toBe(422);
    expect((await rec('put', `/candidates/${c.id}/custom-values`, { values: { adm_shift: 'Rotating' } })).status).toBe(200);
  });
});

describe('admin panel: the asset register', () => {
  it('lists every asset with who holds it and where it stands', async () => {
    const a = await call('post', 'rp-hr', T, `/employees/${ids.emp}/assets`, { assetType: 'mobile_phone', issuedOn: '2025-03-01', imei: '356938035643809', imei2: '356938035643817', accessories: 'Charger and case' });
    expect(a.status).toBe(201); expect(a.body.data).toMatchObject({ imei2: '356938035643817', accessories: 'Charger and case' });
    const r = await call('get', 'rp-hr', T, '/reports/asset_register?status=awaiting_acknowledgement');
    expect(r.status).toBe(200);
    expect(r.body.data.rows.some((x: { imei2: string | null; status: string; employee: string }) => x.imei2 === '356938035643817' && x.status === 'awaiting_acknowledgement' && x.employee === 'Esha')).toBe(true);
    expect((await call('get', 'rp-hr', T, '/reports/asset_register?status=returned')).body.data.rows.some((x: { imei2: string | null }) => x.imei2 === '356938035643817')).toBe(false);
    expect((await rec('get', '/reports/asset_register')).status).toBe(403);
  });
});

describe('employee panel: job qualification, asset quantity and the incentive rule', () => {
  it('a job description carries the qualification it asks for', async () => {
    const j = await rec('post', '/job-requirements', { code: 'J-QUAL', title: 'Analyst', qualification: 'B.Com or MBA' });
    expect(j.status).toBe(201); expect(j.body.data.qualification).toBe('B.Com or MBA');
    expect((await rec('patch', `/job-requirements/${j.body.data.id}`, { qualification: null })).body.data.qualification).toBeNull();
  });
  it('an asset can be more than one of the same item', async () => {
    const a = await call('post', 'rp-hr', T, `/employees/${ids.emp}/assets`, { assetType: 'charger', issuedOn: '2025-02-01', quantity: 2 });
    expect(a.status).toBe(201); expect(a.body.data.quantity).toBe(2);
    expect((await call('post', 'rp-hr', T, `/employees/${ids.emp}/assets`, { assetType: 'charger', issuedOn: '2025-02-01', quantity: 0 })).status).toBe(422);
  });
  it('only a performance manager changes the eligibility period; everyone who recruits can read it', async () => {
    expect((await rec('get', '/incentive-rules')).body.data).toMatchObject({ eligibilityDays: 90 });
    expect((await rec('put', '/incentive-rules', { eligibilityDays: 60 })).status).toBe(403);
    expect((await admin('put', '/incentive-rules', { eligibilityDays: 731 })).status).toBe(422);
    expect((await admin('put', '/incentive-rules', { eligibilityDays: 60 })).body.data).toMatchObject({ eligibilityDays: 60 });
    expect((await rec('get', '/incentive-rules')).body.data).toMatchObject({ eligibilityDays: 60 });
    expect((await call('get', 'rp-urec', U, '/incentive-rules')).body.data).toEqual({ eligibilityDays: 90, auto: null });   // the other company keeps its own
    expect((await admin('put', '/incentive-rules', { eligibilityDays: 90 })).status).toBe(200);
  });
});

describe('admin panel: tasks about an employee, with a file and a bonus', () => {
  it('a task can point at an employee and carry a bonus that is recorded, for approval, when it is finished with a note', async () => {
    const emp = w.users['rp-emp']!;
    expect((await admin('post', '/tasks/assigned', { userId: emp, title: 'x', employeeId: '00000000-0000-4000-8000-000000000000' })).status).toBe(422);
    expect((await admin('post', '/tasks/assigned', { userId: emp, title: 'x', bonusAmount: '0' })).status).toBe(422);
    const t = await admin('post', '/tasks/assigned', { userId: emp, title: 'Collect the laptop', employeeId: ids.recEmp, bonusAmount: '500.00' });
    expect(t.status).toBe(201); expect(t.body.data).toMatchObject({ employeeId: ids.recEmp, bonusAmount: '500.00' });
    const id = t.body.data.id as string;
    expect((await call('get', 'rp-emp', T, '/me/tasks')).body.data.find((i: { id: string }) => i.id === id)).toMatchObject({ bonusAmount: '500.00' });
    expect((await call('post', 'rp-emp', T, `/me/tasks/${id}/complete`)).status).toBe(422);   // a bonus needs a note
    expect((await call('post', 'rp-emp', T, `/me/tasks/${id}/complete`, { note: 'Collected and handed to IT' })).status).toBe(204);
    const earned = ((await admin('get', '/recruiter-earnings')).body.data as Array<{ userId: string; source: string; kind: string; amount: string; status: string; title: string }>).filter((e) => e.source === 'task' && e.userId === emp);
    expect(earned).toEqual([expect.objectContaining({ kind: 'bonus', amount: '500.00', status: 'eligible', title: 'Task bonus: Collect the laptop' })]);   // waits for a person to approve it
    // Reopened before approval: the bonus goes with it.
    expect((await call('post', 'rp-emp', T, `/me/tasks/${id}/reopen`)).status).toBe(204);
    expect(((await admin('get', '/recruiter-earnings')).body.data as Array<{ userId: string; source: string; status: string }>).filter((e) => e.source === 'task' && e.userId === emp).every((e) => e.status === 'void')).toBe(true);
  });
  it('the person hands in a file with the task; nobody else can', async () => {
    const emp = w.users['rp-emp']!;
    const id = (await admin('post', '/tasks/assigned', { userId: emp, title: 'Send the signed form' })).body.data.id as string;
    const file = { filename: 'form.pdf', contentType: 'application/pdf', sizeBytes: 10, sha256: 'b'.repeat(64) };
    expect((await rec('post', `/me/tasks/${id}/attachment`, file)).status).toBe(404);   // not their task
    expect((await call('post', 'rp-emp', T, `/me/tasks/${id}/attachment`, { ...file, contentType: 'text/html' })).status).toBe(422);
    const up = await call('post', 'rp-emp', T, `/me/tasks/${id}/attachment`, file);
    expect(up.status).toBe(201); expect(up.body.data.upload.path).toMatch(/^\/files\/[0-9a-f-]{36}\/content$/);
    expect((await rec2('get', `/tasks/${id}/attachment-link`)).status).not.toBe(200);
  });
  it('tasks filter by team, and a team has a lead', async () => {
    const team = await admin('post', '/org/departments', { code: 'TM-1', name: 'Team One' });
    expect(team.status).toBe(201);
    const tid = team.body.data.id as string;
    expect((await admin('get', `/tasks/assigned?scope=all&departmentId=${tid}`)).body.data).toEqual([]);   // nobody in the team yet
    expect((await admin('get', '/teams')).body.data.find((x: { id: string }) => x.id === tid)).toMatchObject({ name: 'Team One', leadEmployeeId: null, members: 0 });
    expect((await rec('put', `/teams/${tid}/lead`, { employeeId: ids.emp })).status).toBe(403);
    expect((await admin('put', `/teams/${tid}/lead`, { employeeId: '00000000-0000-4000-8000-000000000000' })).status).toBe(422);
    const led = await admin('put', `/teams/${tid}/lead`, { employeeId: ids.emp });
    expect(led.status).toBe(200); expect(led.body.data).toMatchObject({ leadEmployeeId: ids.emp }); expect(led.body.data.leadName).toContain('Esha');
    expect((await admin('put', `/teams/${tid}/lead`, { employeeId: null })).body.data.leadEmployeeId).toBeNull();
  });
});

describe('admin panel: bonus and reward rules, and the life of a policy', () => {
  const close = async () => {
    const c = (await cand({ clientId: ids.client })).body.data;
    await rec('post', `/candidates/${c.id}/stage`, { stage: 'selected_offer' });
    expect((await rec('post', `/candidates/${c.id}/stage`, { stage: 'joined' })).status).toBe(200);
    return c.id as string;
  };
  const byRule = async () => ((await rec('get', '/recruiter-earnings')).body.data as Array<{ source: string; title: string; status: string; amount: string; kind: string }>).filter((e) => e.source === 'rule' && e.title.startsWith('One closure'));
  it('a rule is a draft until it is made active, records once per period, and can then only be retired', async () => {
    const rule = { name: 'One closure', period: 'month', threshold: 1, amount: '1000.00', effectiveFrom: istToday() };
    expect((await rec('post', '/reward-rules', rule)).status).toBe(403);
    expect((await admin('post', '/reward-rules', { ...rule, threshold: 0 })).status).toBe(422);
    const made = await admin('post', '/reward-rules', rule);
    expect(made.status).toBe(201); expect(made.body.data).toMatchObject({ status: 'draft', kind: 'reward', threshold: 1, amount: '1000.00' });
    const id = made.body.data.id as string;
    await close();
    expect(await byRule()).toEqual([]);   // a draft records nothing
    expect((await admin('patch', `/reward-rules/${id}`, { amount: '1500.00' })).body.data.amount).toBe('1500.00');   // a draft can be reworded
    expect((await admin('patch', `/reward-rules/${id}`, { status: 'active' })).body.data.status).toBe('active');
    expect((await admin('patch', `/reward-rules/${id}`, { amount: '9.00' })).status).toBe(409);   // a live rule keeps its terms
    await close();
    expect(await byRule()).toEqual([expect.objectContaining({ kind: 'reward', amount: '1500.00', status: 'eligible' })]);
    await close();
    expect(await byRule()).toHaveLength(1);   // once in a period
    expect((await admin('patch', `/reward-rules/${id}`, { status: 'draft' })).status).toBe(409);
    expect((await admin('patch', `/reward-rules/${id}`, { status: 'retired' })).body.data.status).toBe('retired');
    expect((await rec('get', '/reward-rules')).status).toBe(200);
  });
  it('a policy saved as a draft records nothing, and its effect can be previewed first', async () => {
    const draft = await admin('put', '/incentive-rules', { auto: { status: 'draft', amount: '100.00', appliesTo: 'both', effectiveFrom: istToday() } });
    expect(draft.body.data.auto).toMatchObject({ status: 'draft', enabled: false });
    const id = await close();
    expect(((await rec('get', '/recruiter-earnings')).body.data as Array<{ candidateId: string | null; source: string }>).some((e) => e.candidateId === id && e.source === 'policy')).toBe(false);
    expect((await rec('get', '/incentive-rules/preview')).status).toBe(403);
    const pre = await admin('get', '/incentive-rules/preview');
    expect(pre.status).toBe(200); expect(pre.body.data.days).toBe(90); expect(pre.body.data.closures).toBeGreaterThan(0);
    expect(pre.body.data.total).toBe((pre.body.data.closures * 100).toFixed(2));
    expect((await admin('put', '/incentive-rules', { auto: { status: 'retired', amount: '100.00', appliesTo: 'both', effectiveFrom: istToday() } })).body.data.auto).toMatchObject({ status: 'retired', enabled: false });
  });
  it('when the person leaves before the eligibility date, the waiting incentive is cancelled', async () => {
    await admin('put', '/incentive-rules', { auto: { status: 'active', amount: '2500.00', appliesTo: 'client', effectiveFrom: istToday() } });
    const id = await close();
    const waiting = async () => ((await rec('get', '/recruiter-earnings')).body.data as Array<{ candidateId: string | null; source: string; status: string }>).find((e) => e.candidateId === id && e.source === 'policy');
    expect(await waiting()).toMatchObject({ status: 'pending' });
    const tomorrow = new Date(Date.parse(`${istToday()}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect((await rec('post', `/candidates/${id}/placement-ended`, { leftOn: tomorrow, reason: 'Resigned' })).status).toBe(422);
    expect((await rec('post', `/candidates/${id}/placement-ended`, { leftOn: istToday() })).status).toBe(422);   // a reason is needed
    const left = await rec('post', `/candidates/${id}/placement-ended`, { leftOn: istToday(), reason: 'Resigned in the first week' });
    expect(left.status).toBe(200); expect(left.body.data).toMatchObject({ leftOn: istToday(), leftReason: 'Resigned in the first week' });
    expect(await waiting()).toMatchObject({ status: 'void' });
    const early = (await cand()).body.data;
    expect((await rec('post', `/candidates/${early.id}/placement-ended`, { leftOn: istToday(), reason: 'x' })).status).toBe(409);   // never joined
    await admin('put', '/incentive-rules', { auto: { status: 'retired', amount: '2500.00', appliesTo: 'client', effectiveFrom: istToday() } });
  });
});

describe('admin panel: searching and filtering on your own fields, and salary on a job', () => {
  it('a field marked for it is searched and can be filtered; one that is not matches nothing', async () => {
    const f = await admin('post', '/custom-fields', { entityType: 'candidate', internalKey: 'adm_region', label: 'Region', valueType: 'short_text', searchable: true, filterable: true });
    expect(f.status).toBe(201); expect(f.body.data).toMatchObject({ searchable: true, filterable: true });
    await admin('post', '/custom-fields', { entityType: 'candidate', internalKey: 'adm_plain', label: 'Plain', valueType: 'short_text' });
    const c = (await cand({ custom: { adm_region: 'Konkan', adm_plain: 'Hidden' } })).body.data;
    const rows = async (qs: string) => ((await rec('get', `/candidates?${qs}`)).body.data as Array<{ id: string }>).map((r) => r.id);
    expect(await rows('q=Konkan')).toEqual([c.id]);
    expect(await rows('cfKey=adm_region&cfValue=konkan')).toEqual([c.id]);
    expect(await rows('cfKey=adm_plain&cfValue=Hidden')).toEqual([]);
    expect((await rec('get', '/candidates?cfKey=adm_region')).status).toBe(422);   // both parts are needed
    expect((await admin('patch', `/custom-fields/${f.body.data.id}`, { filterable: false })).body.data.filterable).toBe(false);
    expect(await rows('cfKey=adm_region&cfValue=Konkan')).toEqual([]);
  });
  it('a job carries a salary range with its period', async () => {
    expect((await rec('post', '/job-requirements', { code: 'J-SAL0', title: 'Bad', salaryMin: '900000', salaryMax: '100000' })).status).toBe(422);
    const j = await rec('post', '/job-requirements', { code: 'J-SAL', title: 'Paid role', salaryMin: '500000', salaryMax: '800000' });
    expect(j.status).toBe(201); expect(j.body.data).toMatchObject({ salaryPeriod: 'year' });
    expect(Number(j.body.data.salaryMin)).toBe(500000); expect(Number(j.body.data.salaryMax)).toBe(800000);
    expect((await rec('patch', `/job-requirements/${j.body.data.id}`, { salaryMax: '400000' })).status).toBe(422);
    expect((await rec('patch', `/job-requirements/${j.body.data.id}`, { salaryMin: null, salaryMax: null })).body.data).toMatchObject({ salaryMin: null, salaryMax: null, salaryPeriod: null });
  });
});

describe('admin panel: asset due dates, a SIM switched off, and a document turned down', () => {
  it('an asset past its due-back date is overdue until the date is cleared or it comes back', async () => {
    const a = await call('post', 'rp-hr', T, `/employees/${ids.emp}/assets`, { assetType: 'laptop', issuedOn: '2025-01-01', dueBackOn: '2025-02-01', serialNumber: 'DUE-1' });
    expect(a.status).toBe(201); expect(a.body.data).toMatchObject({ dueBackOn: '2025-02-01', overdue: true });
    const id = a.body.data.id as string;
    expect((await call('get', 'rp-hr', T, '/reports/asset_register?status=overdue')).body.data.rows.some((x: { serialNumber: string | null; status: string }) => x.serialNumber === 'DUE-1' && x.status === 'overdue')).toBe(true);
    expect((await rec('patch', `/assets/${id}`, { dueBackOn: null })).status).toBe(403);
    expect((await call('patch', 'rp-hr', T, `/assets/${id}`, { dueBackOn: '2024-12-01' })).status).toBe(422);   // before it was issued
    expect((await call('patch', 'rp-hr', T, `/assets/${id}`, { simDeactivatedOn: '2025-03-01' })).status).toBe(422);   // a laptop has no SIM
    expect((await call('patch', 'rp-hr', T, `/assets/${id}`, { dueBackOn: null })).body.data).toMatchObject({ dueBackOn: null, overdue: false });
    const sim = (await call('post', 'rp-hr', T, `/employees/${ids.emp}/assets`, { assetType: 'sim_card', issuedOn: '2025-01-01', simNumber: '+919820012345' })).body.data.id as string;
    expect((await call('patch', 'rp-hr', T, `/assets/${sim}`, { simDeactivatedOn: '2025-03-01' })).body.data).toMatchObject({ simDeactivatedOn: '2025-03-01' });
  });
  it('HR turns a document down with a note and the employee is told', async () => {
    const doc = ((await call('get', 'rp-hr', T, `/employees/${ids.emp}/documents`)).body.data as Array<{ id: string; review: string }>)[0]!;
    expect(doc.review).toBe('pending');
    expect((await call('post', 'rp-hr', T, `/documents/${doc.id}/reject`, {})).status).toBe(422);
    expect((await rec('post', `/documents/${doc.id}/reject`, { note: 'x' })).status).toBe(403);
    const r = await call('post', 'rp-hr', T, `/documents/${doc.id}/reject`, { note: 'The scan is blurred' });
    expect(r.status).toBe(200); expect(r.body.data).toMatchObject({ review: 'rejected', reviewNote: 'The scan is blurred' });
    expect((await call('get', 'rp-emp', T, '/me/notifications')).body.data.some((n: { eventKey: string; data: { documentId?: string } }) => n.eventKey === 'document.rejected' && n.data.documentId === doc.id)).toBe(true);
  });
});

describe('admin panel: notifications by email and at a set time', () => {
  it('an automatic notification can also go by email; a message set for later can be cancelled until then', async () => {
    const t = await admin('put', '/notification-templates/events/task.assigned', { title: '{title}', email: true });
    expect(t.status).toBe(200); expect(t.body.data).toMatchObject({ email: true });
    await admin('put', '/notification-templates/events/task.assigned', { title: '{title}', email: false, active: false });
    const audience = { type: 'role', id: 'recruiter' };
    const soon = new Date(Date.now() + 10_000).toISOString(); const later = new Date(Date.now() + 2 * 3_600_000).toISOString();
    expect((await admin('post', '/notifications/send', { title: 'Too soon', audience, sendAt: soon })).status).toBe(422);
    expect((await admin('post', '/notifications/send', { title: 'Too far', audience, sendAt: new Date(Date.now() + 61 * 86_400_000).toISOString() })).status).toBe(422);
    const held = await admin('post', '/notifications/send', { title: 'Friday review', audience, email: true, sendAt: later });
    expect(held.status).toBe(201); expect(held.body.data).toMatchObject({ status: 'scheduled', email: true, recipientCount: 2 });
    expect((await rec('get', '/me/notifications')).body.data.some((n: { title: string }) => n.title === 'Friday review')).toBe(false);   // not before its time
    expect((await call('post', 'rp-hr', T, `/notifications/sent/${held.body.data.id}/cancel`)).status).toBe(403);
    expect((await admin('post', `/notifications/sent/${held.body.data.id}/cancel`)).body.data).toMatchObject({ status: 'cancelled' });
    expect((await admin('post', `/notifications/sent/${held.body.data.id}/cancel`)).status).toBe(409);
    const now = await admin('post', '/notifications/send', { title: 'Sent now', audience });
    expect(now.body.data).toMatchObject({ status: 'sent', email: false });
    expect((await admin('post', `/notifications/sent/${now.body.data.id}/cancel`)).status).toBe(409);   // already delivered
  });
});

describe('the candidates screen: counts, groups, filters and remarks', () => {
  it('counts each group once and lists exactly the candidates it counted', async () => {
    const before = (await rec2('get', '/candidates/summary?mine=true')).body.data;
    const mk = async (o: object) => (await rec2('post', '/candidates', { firstName: 'Grp', lastName: `S${++seq}`, phone: `+9198300${String(10000 + seq)}`, ...o })).body.data.id as string;
    const yes = await mk({ city: 'Nashik', roleTitle: 'Telesales', totalExperienceMonths: 30 });
    const no = await mk({ city: 'nashik', roleTitle: 'Support', totalExperienceMonths: 6 });
    const moving = await mk({}); const quiet = await mk({});
    expect((await rec2('post', `/candidates/${yes}/call`, { callStatus: 'interested', note: 'Can join next month' })).status).toBe(200);
    await rec2('post', `/candidates/${no}/call`, { callStatus: 'not_interested' });
    await rec2('post', `/candidates/${moving}/stage`, { stage: 'screening' });
    const after = (await rec2('get', '/candidates/summary?mine=true')).body.data;
    expect(after).toMatchObject({ total: before.total + 4, thisMonth: before.thisMonth + 4, interested: before.interested + 1, inProcess: before.inProcess + 1, closed: before.closed + 1, selected: before.selected });
    expect(after.cities.filter((x: string) => x.toLowerCase() === 'nashik')).toHaveLength(1);   // one place, however it was typed
    expect(after.roles).toEqual(expect.arrayContaining(['Support', 'Telesales']));
    const ids2 = async (qs: string) => ((await rec2('get', `/candidates?mine=true&limit=100&${qs}`)).body.data as Array<{ id: string }>).map((r) => r.id);
    expect(await ids2('bucket=interested')).toContain(yes); expect(await ids2('bucket=interested')).not.toContain(quiet);
    expect(await ids2('bucket=closed')).toContain(no); expect(await ids2('bucket=in_process')).toContain(moving);
    expect((await ids2('bucket=interested')).length).toBe(after.interested);
    expect((await ids2('city=NASHIK')).sort()).toEqual([yes, no].sort());
    expect(await ids2('role=Telesales')).toEqual([yes]);
    expect(await ids2('city=Nashik&expMin=12&expMax=36')).toEqual([yes]);
    expect((await rec2('get', '/candidates?expMin=36&expMax=12')).status).toBe(422);
    expect((await rec2('get', '/candidates?bucket=nope')).status).toBe(422);
    const rows = (await rec2('get', '/candidates?mine=true&limit=100&withRemark=true')).body.data as Array<{ id: string; remark?: string | null }>;
    expect(rows.find((r) => r.id === yes)!.remark).toBe('Can join next month');   // the note, without the "Call: interested." in front
    expect(rows.find((r) => r.id === no)!.remark).toBeNull();
    expect((await admin('get', `/candidates/summary?recruiterUserId=${w.users['rp-rec2']}`)).body.data.total).toBe(after.total);
    expect((await call('get', 'rp-emp', T, '/candidates/summary')).status).toBe(403);
  });
});

describe('the candidates screen: numbered pages, languages and handing candidates over', () => {
  it('a numbered page carries the total that matches the filters', async () => {
    const one = await rec2('get', '/candidates?mine=true&page=1&limit=2');
    expect(one.status).toBe(200); expect(one.body.data).toHaveLength(2);
    const total = one.body.page.total as number;
    expect(total).toBe((await rec2('get', '/candidates/summary?mine=true')).body.data.total);
    const two = await rec2('get', '/candidates?mine=true&page=2&limit=2');
    expect(two.body.page.total).toBe(total);
    expect(two.body.data.some((r: { id: string }) => one.body.data.some((x: { id: string }) => x.id === r.id))).toBe(false);   // no row twice
    expect((await rec2('get', '/candidates?mine=true&page=9999&limit=2')).body.data).toEqual([]);
    expect((await rec2('get', '/candidates?mine=true&bucket=closed&page=1')).body.page.total).toBe((await rec2('get', '/candidates/summary?mine=true')).body.data.closed);
    expect((await rec2('get', '/candidates?page=0')).status).toBe(422);
    expect((await rec2('get', '/candidates?mine=true')).body.page.total).toBeUndefined();   // the cursor way is unchanged
  });
  it('a candidate carries the languages they speak, and they are searched', async () => {
    const c = await rec2('post', '/candidates', { firstName: 'Lang', phone: '+919830099001', languages: ['Konkani', 'Konkani', 'English'] });
    expect(c.status).toBe(201); expect(c.body.data.languages).toEqual(['Konkani', 'English']);
    expect(((await rec2('get', '/candidates?mine=true&q=konkani')).body.data as Array<{ id: string }>).map((r) => r.id)).toEqual([c.body.data.id]);
    const up = await rec2('patch', `/candidates/${c.body.data.id}`, { languages: ['Tulu'], version: c.body.data.version });
    expect(up.status).toBe(200); expect(up.body.data.languages).toEqual(['Tulu']);
    expect((await rec('get', '/candidate-fields')).body.data.some((f: { key: string; inTable: boolean }) => f.key === 'languages' && f.inTable)).toBe(true);
  });
  it('several candidates go to another recruiter in one step', async () => {
    const a1 = (await cand()).body.data.id as string; const a2 = (await cand()).body.data.id as string;
    const to = w.users['rp-rec2']!;
    expect((await call('post', 'rp-emp', T, '/candidates/bulk-assign', { ids: [a1], recruiterUserId: to })).status).toBe(403);
    expect((await rec('post', '/candidates/bulk-assign', { ids: [], recruiterUserId: to })).status).toBe(422);
    expect((await rec('post', '/candidates/bulk-assign', { ids: [a1], recruiterUserId: w.users['rp-urec'] })).status).toBe(422);   // someone in another company
    const moved = await rec('post', '/candidates/bulk-assign', { ids: [a1, a2, a1], recruiterUserId: to });
    expect(moved.status).toBe(200); expect(moved.body.data).toEqual({ changed: 2, skipped: 0 });
    expect((await admin('get', `/candidates/${a1}`)).body.data.recruiterUserId).toBe(to);
    expect((await rec('post', '/candidates/bulk-assign', { ids: [a1, a2], recruiterUserId: to })).body.data).toEqual({ changed: 0, skipped: 2 });
  });
});

describe('who sees candidates and their salary', () => {
  it('an administrator and HR see the salary columns; HR only reads; other staff see nothing', async () => {
    const c = (await rec('post', '/candidates', { firstName: 'Pay', phone: '+919830099777', currentCtc: '400000', expectedCtc: '500000' })).body.data;
    for (const who of ['rpa-root', 'rp-hr']) {
      const got = await call('get', who, T, `/candidates/${c.id}`);
      expect(got.status).toBe(200); expect(Number(got.body.data.currentCtc)).toBe(400000); expect(Number(got.body.data.expectedCtc)).toBe(500000);
    }
    expect((await call('get', 'rp-hr', T, '/candidates?limit=5')).status).toBe(200);
    expect((await call('get', 'rp-hr', T, '/candidates/summary')).status).toBe(200);
    expect((await call('post', 'rp-hr', T, '/candidates', { firstName: 'No', phone: '+919830099778' })).status).toBe(403);
    expect((await call('patch', 'rp-hr', T, `/candidates/${c.id}`, { city: 'Pune', version: c.version })).status).toBe(403);
    expect((await call('get', 'rp-emp', T, `/candidates/${c.id}`)).status).toBe(403);
    expect((await call('get', 'rp-mgr', T, '/candidates')).status).toBe(403);
  });
});

describe('one stored form per phone number', () => {
  it('an Indian mobile number typed any way is saved as +91 and ten digits, and is caught as a duplicate', async () => {
    const a = await rec('post', '/candidates', { firstName: 'Phone', phone: '98301 22334' });
    expect(a.status).toBe(201); expect(a.body.data.phone).toBe('+919830122334');
    for (const typed of ['+91 98301 22334', '098301-22334', '919830122334']) {
      expect((await rec('post', '/candidates', { firstName: 'Again', phone: typed })).status).toBe(409);
    }
    const abroad = await rec('post', '/candidates', { firstName: 'Abroad', phone: '+44 20 7946 0958' });
    expect(abroad.body.data.phone).toBe('+442079460958');
    const edited = await rec('patch', `/candidates/${abroad.body.data.id}`, { phone: '0 98301 55667', version: abroad.body.data.version });
    expect(edited.body.data.phone).toBe('+919830155667');
  });

  it('search finds a number however it is typed', async () => {
    for (const typed of ['98301 22334', '+91 98301-22334', '098301 22334', '30122']) {
      const r = await rec('get', `/candidates?q=${encodeURIComponent(typed)}`);
      expect(r.status).toBe(200);
      expect(r.body.data.map((c: { phone: string | null }) => c.phone)).toContain('+919830122334');
    }
  });
});
