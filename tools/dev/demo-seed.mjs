#!/usr/bin/env node
/**
 * DEVELOPER-ONLY: creates a demo company with one account per role, so you can sign in and click around.
 * Needs: database migrated, API running (:4000) with OIDC_ISSUER=http://localhost:3000/dev-idp, web app running (:3000), and your .env loaded (DATABASE_*, OPERATOR_EMAIL optional).
 *   pnpm dev:demo
 */
import { spawnSync } from 'node:child_process';

if (process.env.NODE_ENV === 'production') { console.error('demo-seed refuses to run in production.'); process.exit(1); }
const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WEB = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const SLUG = 'demo';
const tok = async (e) => { const r = await fetch(`${WEB}/dev-idp/token?email=${e}`); if (!r.ok) throw new Error(`developer sign-in not reachable at ${WEB} (${e}). Is the web app running (pnpm dev)?`); return (await r.json()).token; };
const call = async (token, method, path, body, tenant) => {
  const r = await fetch(API + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(tenant ? { 'x-tenant-id': tenant } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(j?.error ?? j)}`);
  return j;
};

const owner = await tok('owner@demo.test');
let companies = [];
try { companies = (await call(owner, 'GET', '/me')).data.companies; } catch (e) { throw new Error(`API not reachable at ${API}: ${e.message}`); }
let tenant = companies.find((c) => c.slug === SLUG || /demo/i.test(c.name))?.id;

if (!tenant) {
  const r = spawnSync('node', ['packages/database/dist/cli.js', 'create-company', SLUG, '--name', 'Demo Company Pvt Ltd', '--display', 'Demo Company', '--admin-email', 'owner@demo.test', '--operator', process.env.OPERATOR_EMAIL ?? 'dev@demo.test', '--print-link'], { encoding: 'utf8', env: process.env });
  if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error('create-company failed (build first: pnpm build; and load .env).'); }
  const token = decodeURIComponent((r.stdout.match(/token=([^\s]+)/) ?? [])[1] ?? '');
  await call(owner, 'POST', '/access/invitations/accept', { token });
  tenant = (await call(owner, 'GET', '/me')).data.companies[0].id;
  console.log('created company "Demo Company"');
} else console.log('company already exists, topping up');

const personas = { 'hr@demo.test': ['hr_admin'], 'finance@demo.test': ['finance_payroll'], 'approver@demo.test': ['payroll_approver'], 'recruiter@demo.test': ['recruiter'], 'manager@demo.test': ['department_manager'], 'employee@demo.test': ['employee'] };
for (const [email, roleKeys] of Object.entries(personas)) {
  try {
    const inv = await call(owner, 'POST', '/access/invitations', { email, roleKeys, branchScope: 'all' }, tenant);
    await call(await tok(email), 'POST', '/access/invitations/accept', { token: inv.data.acceptToken });
    console.log('  added', email, roleKeys.join(','));
  } catch (e) { console.log('  skipped', email, '-', String(e.message).slice(0, 90)); }
}

// A branch and a few people, so lists are not empty. The employee login is linked to a real employee record.
let branch = (await call(owner, 'GET', '/branches', undefined, tenant)).data?.[0];
if (!branch) branch = (await call(owner, 'POST', '/branches', { code: 'HQ', name: 'Head office', timezone: 'Asia/Kolkata' }, tenant)).data;
const people = [['Asha', 'Verma', 'employee@demo.test'], ['Ravi', 'Nair', 'ravi@demo.test'], ['Meera', 'Iyer', 'meera@demo.test']];
const existing = (await call(owner, 'GET', '/employees?limit=100', undefined, tenant)).data ?? [];
for (const [firstName, lastName, workEmail] of people) {
  if (existing.some((e) => e.workEmail === workEmail)) continue;
  await call(owner, 'POST', '/employees', { firstName, lastName, workEmail, branchId: branch.id, joinedAt: '2026-04-01' }, tenant);
  console.log('  employee', firstName, lastName);
}
// Link the employee@ login to its employee record (so My profile, leave, attendance and payslips work for that account).
const users = (await call(owner, 'GET', '/access/users', undefined, tenant)).data;
const login = users.find((x) => x.email === 'employee@demo.test');
const emp = ((await call(owner, 'GET', '/employees?limit=100', undefined, tenant)).data ?? []).find((e) => e.workEmail === 'employee@demo.test');
if (login && emp && !login.employeeId) { await call(owner, 'PUT', `/employees/${emp.id}/login`, { userId: login.userId }, tenant); console.log('  linked employee@demo.test to', emp.firstName); }
// ---- demo leave types: casual, sick and earned leave, each with an active policy, then one accrual run -----------------
// Only when the company has no leave types yet, so a second run changes nothing.
try {
  const types = (await call(owner, 'GET', '/leave/types', undefined, tenant)).data ?? [];
  if (types.length === 0) {
    const fyStart = (() => { const d = new Date(Date.now() + 5.5 * 3600_000); const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; return `${y}-04-01`; })();
    const plans = [
      [{ code: 'CL', name: 'Casual leave' }, { accrualFrequency: 'monthly', accrualDays: '1', carryForwardMaxDays: '0' }],
      [{ code: 'SL', name: 'Sick leave' }, { accrualFrequency: 'yearly', accrualDays: '7', carryForwardMaxDays: '0' }],
      [{ code: 'EL', name: 'Earned leave' }, { accrualFrequency: 'monthly', accrualDays: '1.25', carryForwardMaxDays: '30', eligibleAfterDays: 90 }],
    ];
    for (const [type, policy] of plans) {
      const t = (await call(owner, 'POST', '/leave/types', type, tenant)).data;
      const pol = (await call(owner, 'POST', '/leave/policies', { leaveTypeId: t.id, effectiveFrom: fyStart, ...policy }, tenant)).data;
      await call(owner, 'POST', `/leave/policies/${pol.id}/activate`, {}, tenant);
    }
    const run = (await call(owner, 'POST', '/leave/accrual/run', {}, tenant)).data;
    console.log(`  leave: casual, sick and earned leave set up; ${run?.granted ?? 0} balance grants`);
  }
} catch (e) { console.log('  leave types skipped -', String(e.message).slice(0, 160)); }

// ---- recruiter demo: a desk, a few jobs and candidates, a target and an incentive -------------------------------------
// Only on the first run (no clients yet), so running the seed again never duplicates any of it.
try {
  const rec = await tok('recruiter@demo.test');
  const clients = (await call(owner, 'GET', '/clients', undefined, tenant)).data ?? [];
  if (clients.length === 0) {
    // The recruiter is also an employee, so their profile, leave and attendance work.
    const allEmps = (await call(owner, 'GET', '/employees?limit=100', undefined, tenant)).data ?? [];
    let kiran = allEmps.find((e) => e.workEmail === 'recruiter@demo.test');
    if (!kiran) kiran = (await call(owner, 'POST', '/employees', { firstName: 'Kiran', lastName: 'Rao', workEmail: 'recruiter@demo.test', officePhone: '+912240001234', branchId: branch.id, joinedAt: '2025-07-01' }, tenant)).data;
    const recLogin = (await call(owner, 'GET', '/access/users', undefined, tenant)).data.find((x) => x.email === 'recruiter@demo.test');
    if (recLogin && !recLogin.employeeId) await call(owner, 'PUT', `/employees/${kiran.id}/login`, { userId: recLogin.userId }, tenant);
    await call(owner, 'POST', `/employees/${kiran.id}/assets`, { assetType: 'laptop', description: 'Dell Latitude 5440, 16 GB', serialNumber: 'DL5440-0192', issuedOn: '2025-07-01', conditionOnIssue: 'New, with charger' }, tenant);
    await call(owner, 'POST', `/employees/${kiran.id}/assets`, { assetType: 'sim_card', description: 'Jio postpaid, office number', serialNumber: '8991-1020-3344', issuedOn: '2025-07-01' }, tenant);
    await call(owner, 'POST', `/employees/${kiran.id}/education`, { level: 'graduation', qualification: 'BBA, Human Resources', institution: 'Christ University', boardUniversity: 'Christ University', yearOfPassing: 2021, score: '7.9 CGPA' }, tenant);

    const acme = (await call(rec, 'POST', '/clients', { code: 'ACME', name: 'Acme Technologies', contact: { name: 'Priya Shah', email: 'priya@acme.example' } }, tenant)).data;
    const nova = (await call(rec, 'POST', '/clients', { code: 'NOVA', name: 'Nova Retail', contact: { name: 'Arjun Mehta' } }, tenant)).data;
    const jd = async (b) => (await call(rec, 'POST', '/job-requirements', b, tenant)).data;
    const java = await jd({ code: 'ACME-JAVA-01', title: 'Java Backend Developer', clientId: acme.id, location: 'Pune', openings: 3, experienceMinMonths: 36, experienceMaxMonths: 72, budget: '12–18 LPA',
      skills: ['Java', 'Spring Boot', 'SQL', 'Microservices'], description: 'Build and run the payments platform.\n\n- 3 to 6 years with Java and Spring Boot\n- Comfortable with SQL and REST APIs\n- Hybrid: 3 days a week in the Pune office' });
    const store = await jd({ code: 'NOVA-SM-02', title: 'Store Manager', clientId: nova.id, location: 'Mumbai', openings: 2, experienceMinMonths: 48, budget: '6–8 LPA', skills: ['Retail', 'Team handling'],
      description: 'Run a 40-person store: staff rosters, stock and daily sales targets.' });
    const hold = await jd({ code: 'ACME-QA-03', title: 'QA Engineer', clientId: acme.id, location: 'Remote', openings: 1, experienceMinMonths: 24, skills: ['Selenium', 'API testing'] });
    await call(rec, 'PATCH', `/job-requirements/${hold.id}`, { status: 'on_hold' }, tenant);

    const people = [
      ['Rahul', 'Sharma', '+919820011001', java, 'interested', 'interview'], ['Sneha', 'Kulkarni', '+919820011002', java, 'interested', 'selected_offer'],
      ['Vikram', 'Singh', '+919820011003', java, 'call_back', 'lead_new'], ['Pooja', 'Desai', '+919820011004', store, 'interested', 'submitted_to_client'],
      ['Amit', 'Joshi', '+919820011005', store, 'no_answer', 'lead_new'], ['Neha', 'Gupta', '+919820011006', java, 'not_interested', 'contacted'],
      ['Karan', 'Malhotra', '+919820011007', store, 'interested', 'joined'], ['Divya', 'Menon', '+919820011008', java, null, 'lead_new'],
    ];
    const made = {};
    for (const [firstName, lastName, phone, job, callStatus, stage] of people) {
      const c = (await call(rec, 'POST', '/candidates', { firstName, lastName, phone, jobRequirementId: job.id, clientId: job.clientId, roleTitle: job.title, source: 'Naukri', totalExperienceMonths: 48, noticePeriodDays: 30 }, tenant)).data;
      made[firstName] = c;
      if (callStatus) await call(rec, 'POST', `/candidates/${c.id}/call`, { callStatus, ...(callStatus === 'call_back' ? { callBackAt: new Date(Date.now() + 26 * 3600_000).toISOString() } : {}) }, tenant);
      if (stage === 'joined') {
        await call(rec, 'POST', `/candidates/${c.id}/stage`, { stage: 'selected_offer' }, tenant);
        await call(rec, 'POST', `/candidates/${c.id}/stage`, { stage: 'joined' }, tenant);
      } else if (stage !== 'lead_new') await call(rec, 'POST', `/candidates/${c.id}/stage`, { stage }, tenant);
    }
    const tomorrow = new Date(Date.now() + 24 * 3600_000); tomorrow.setUTCHours(5, 30, 0, 0);   // 11:00 India time
    await call(rec, 'POST', `/candidates/${made.Rahul.id}/interviews`, { roundName: 'Technical round 1', scheduledAt: tomorrow.toISOString(), mode: 'video', location: 'https://meet.example.com/acme-java', interviewer: 'Priya Shah (Acme)' }, tenant);
    await call(rec, 'POST', '/me/tasks', { title: 'Send the Java JD to three new profiles', priority: 'high', dueAt: new Date(Date.now() + 4 * 3600_000).toISOString() }, tenant);

    const month = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);
    await call(owner, 'PUT', '/recruiter-targets', { userId: recLogin.userId, month, targetClosures: 4 }, tenant);
    await call(owner, 'POST', '/recruiter-earnings', { userId: recLogin.userId, kind: 'incentive', amount: '5000.00', earnedOn: `${month}-01`, title: 'Placement: Karan Malhotra at Nova Retail' }, tenant);
    console.log('  recruiter desk: 2 clients, 3 job descriptions, 8 candidates, 1 interview, 1 placement, target and incentive');
  }
} catch (e) { console.log('  recruiter demo skipped -', String(e.message).slice(0, 160)); }

console.log('\nDone. Open http://localhost:3000 and sign in with any account below (password: ' + (process.env.DEV_LOGIN_PASSWORD ?? 'Demo@12345') + ')\n  owner@demo.test  hr@demo.test  finance@demo.test  approver@demo.test  recruiter@demo.test  manager@demo.test  employee@demo.test');
