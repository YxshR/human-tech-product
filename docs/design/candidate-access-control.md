# Candidate page and admin-controlled access: design proposal

Status: **proposal, waiting for your decision.** Nothing in this file has been built yet.
Written: 2026-12-15.

---

## 0. The short version (read this first)

You want the Candidate page, and later almost everything in the app, to behave like a real company:

- The **top person (admin)** decides what every person can see and do.
- This works **per role** (all HRs) **and per person** (this one HR is different).
- For each action a person gets one of three levels: **Allowed**, **Needs approval**, or **Not allowed**.
- When a person needs approval, the request goes **up the company hierarchy** to someone who is allowed to decide. That could be a manager, the CEO, a co-founder, HR, or the admin, depending on what the admin has given them.
- **Delete never really deletes.** It archives, and archived candidates disappear for everyone, admin included.

What I propose to build, in order:

1. **Switches per role and per person** (the foundation).
2. **An admin screen** to flip those switches.
3. **Column control** per role and per person.
4. **Approval requests** (Export first, then Delete).
5. **Delete means archive, hidden for everyone.**

Two things I told you earlier need correcting:

- I said approvals would reuse "the existing approval system". After reading the code, that system is **only database tables. No code uses it.** Building approvals therefore means building the approval logic itself (section 4.4).
- Built-in roles (HR Admin, Recruiter and so on) are **locked**. Today the admin can only create a brand-new custom role. That is why this proposal adds overrides instead of editing built-in roles.

Decisions I need from you are collected in **section 10**. Each has my recommended answer, so you can reply "go with your recommendations".

---

## 1. What you asked for (in my words, please check it)

### 1.1 The Candidate page
- Copy the **layout and behaviour** of your reference screenshot only: header, six summary cards, status tabs, filter bar, table, count line, rows per page, page numbers.
- **Do not copy** the sidebar, the theme or the data. Keep Convoy's own look and real data.
- **No "Apply Filters" button for anyone.** Filters apply as soon as they are picked. Reset stays. Search stays, with a better design and behaviour.
- Non-admin people do **not** see the Recruiter column or the Date column, and not the Recruiter or Date filters either. Admin sees everything.
- The screenshot's table is only the **default**. The admin can change what each role (or person) sees.

### 1.2 Admin power over everything
- The admin can give or take away: seeing the page at all, seeing the recruiter name, seeing dates, seeing salary, adding, editing, deleting, exporting.
- This is **per role and per person**. Example you gave: 5 HRs, 4 of them have one setup, the 5th has a different one.
- "Almost all things" should work this way, not only the Candidate page.

### 1.3 Delete
- No permanent delete anywhere. **Delete = archive.**
- Archived candidates are **never shown** to anyone, **including the admin**.
- Whether a person may delete at all is the admin's choice (maybe HR, maybe nobody else).

### 1.4 Approval ("ask first")
- Export can be: allowed freely, needs approval, or not allowed. Same idea for other actions.
- When a person needs approval, they click the button, a request is sent, someone approves or rejects.
- **Who approves follows the company hierarchy**, like a real company:
  - Example: you sign up as the founder and create two levels, "Co-founder" and "CEO". The CEO runs the company and adds many people. You can give the CEO or the co-founder full admin power, so they can decide too. It could also be HR.
  - If HR is allowed to do something **without** approval, HR just does it.
  - If HR is **not** allowed to do it without approval, HR asks **their manager**.

(You wrote "import" once. I read it as **export**, because you described a person clicking Export. Tell me if you meant importing candidates too.)

---

## 2. What the app does today (research)

I read the access, approval, export, candidate and hierarchy code. Plain facts:

| Topic | What is there today | Why it matters |
|---|---|---|
| Who can do what | A person has one or more **roles**. Each role is a fixed list of permissions. Permissions are loaded on every request from `membership_roles` and `role_permissions`. | Everything is per role. There is nothing per person. |
| Built-in roles | Nine roles (Company Admin, HR Admin, Recruiter, Finance, Approver, Store Manager, Department Manager, Employee, Auditor). **They cannot be edited.** | The admin cannot tweak HR. They must create a custom role. |
| Custom roles | The admin can create a role by ticking permissions, and assign it to people. A person cannot be given more than the admin holds. | A workable but clumsy path. It still cannot do "one HR different". |
| Per-person settings | None for permissions. Only branch scope (which offices someone sees). | This is the main gap. |
| Hierarchy | Every employee has a **manager** (`employees.manager_id`), with a check that stops loops. The app can already ask "who reports to me, directly or not". | This is the company hierarchy we need for approvals. |
| Leave approval | A manager with `leave.approve` can decide leave for people in their reporting line. | Proof that "approve inside my team" already works for leave. |
| Approval tables | `approval_workflows`, `approval_requests`, `approval_steps` exist in the database. **No code reads or writes them.** Their allowed subject list is fixed (leave, attendance correction, salary, profile change, payroll adjustment). | We would have to build the approval logic ourselves anyway. |
| Export | Exporting candidates needs `candidate.export`. If you hold it, you download straight away. There is an `export_jobs` table. | No "ask first" step exists. |
| Notifications | A `notifications` table exists. | We can notify approvers and requesters. |
| Columns | One company-wide setting (`candidate_field_settings`, edited in Settings, "Calling sheet fields"). | No per-role or per-person columns. |
| Archive | Candidates can be archived and restored. The list has an archived view. The detail page has Archive and Restore. | We must remove restore and the archived view for everyone. |
| Critical actions | Permissions marked "critical" (like changing roles) need two-step sign-in (authenticator app). | Changing access should stay behind two-step sign-in. |
| Safety rules | ADR 0007: no role may both prepare and approve the same payroll, salary or bank change. Tests assert it. | Overrides must **never** break this (section 4.6). |

What I already built in the previous steps (kept in this design):
- Live filters and search with no Apply button.
- Two permissions, `candidate.read_recruiter` and `candidate.read_added_date`, that hide the Recruiter and Date columns, their filters and their API fields. Only Company Admin has them by default.
- Row menu shortcuts and an Archived tab. (The Archived tab will be **removed** under this proposal.)
- All API tests pass (360). Nothing is committed yet.

---

## 3. How a real company works, and how the app should copy it

Picture the company you described.

```
Founder (you, the admin)
 ├── Co-founder  - given full decision power by you
 └── CEO         - given full decision power by you
      ├── HR head
      │    ├── HR 1, HR 2, HR 3, HR 4   (same setup)
      │    └── HR 5                      (different setup)
      ├── Recruitment head
      │    └── Recruiters
      └── Other managers and employees
```

Three simple ideas make this work:

1. **A person's level for an action** (set by the admin):
   - **Allowed**: do it directly.
   - **Needs approval**: can start it, but someone must approve first.
   - **Not allowed**: the button does not exist for them.
2. **Reporting line**: each person has a manager. This already exists.
3. **Approval power**: some people are trusted to say yes or no. The admin hands this out. Typical holders are the CEO, co-founder, HR head, or a manager.

### 3.1 Who gets the approval request (the rule)

When someone with **Needs approval** clicks an action:

1. The request goes to **their manager**.
2. The manager can decide **only if** the manager has approval power **and** is themselves **Allowed** to do that action. (You cannot approve something you could not do yourself.)
3. If the manager cannot decide, or has no approval power, the request moves **up one level**, and so on.
4. If nobody in the chain can decide (or the person has no manager), it goes to the **admins** (anyone holding full admin power: you, or the CEO or co-founder you promoted).
5. Nobody can approve their **own** request.

Why this matches a real company: the nearest responsible boss decides, and bigger decisions climb the ladder. The admin can still step in at the top.

### 3.2 Examples

| Situation | What happens |
|---|---|
| HR 1 is **Allowed** to export | Clicks Export, the file downloads. No approval. |
| HR 5 is **Needs approval** for export | Clicks Export, the request goes to HR 5's manager (say the HR head). HR head approves, HR 5 gets the download. |
| HR 5's manager has no approval power | The request climbs to the CEO. |
| The CEO is also "Needs approval" for export | The CEO cannot approve, so it climbs to you (admin). |
| A recruiter is **Not allowed** to export | No Export button. The API also refuses. |
| Someone with no manager asks | Goes straight to the admins. |

---

## 4. The design in detail

### 4.1 Switches per role and per person ("access overrides")

One new table stores overrides. A row says: *for this role (or this person), this permission is Allowed / Needs approval / Not allowed*.

```
access_overrides
  tenant_id
  subject_kind   'role' | 'user'
  subject_key    the role key, or the user id
  permission_key e.g. candidate.export
  level          'allow' | 'ask' | 'deny'
  set_by, set_at
```

**How a person's final level is worked out**, from strongest to weakest:

1. The person's own override.
2. Their role's override.
3. The built-in role's default (what it grants today).

If a person has several roles, I take the **most permissive** level among their roles (Allowed beats Needs approval beats Not allowed), then apply their personal override on top. (Decision 3 in section 10.)

Because the table is keyed by `permission_key`, it can cover **every permission in the app**, not only candidates. That is how "almost all things" becomes possible.

### 4.2 The approval power

A new permission, `access.approve_requests`, means "I can decide requests". The admin can hand it to anyone (CEO, co-founder, HR head, a manager). Without it, a person never sees the Requests inbox.

### 4.3 Columns per role and per person

```
candidate_column_access
  tenant_id, subject_kind, subject_key, field_key, visible
```

- The company default (Settings, "Calling sheet fields") stays as the starting point.
- The admin can then hide or show columns **per role or per person**.
- Final columns = company default, minus anything hidden for that person or role.
- Hidden columns are **removed on the server** too, so they never reach the browser. Hiding on screen only would not be safe.
- Recruiter, Date and Salary stay protected by their permissions, and show as columns in the same screen so the admin sees one place.

### 4.4 Approval requests

A new generic table, built for this job (I recommend **not** reusing the dormant approval tables, whose subject list is fixed and which have no code behind them):

```
action_requests
  id, tenant_id
  action_key      e.g. candidate.export, candidate.archive
  requested_by
  payload         the filters or the target candidate
  status          pending | approved | rejected | cancelled | expired
  assigned_to     the person who must decide now
  decided_by, decided_at, comment
  created_at
```

The first two actions are covered:

**Export (`candidate.export`)**
1. Person clicks Export (level = Needs approval).
2. A request is created with the current filters **frozen** (so they cannot change them after approval).
3. The approver gets a notification and sees it in **Requests**.
4. On approve, the requester is notified and gets a **one-time download**. It expires (recommended 24 hours). On reject, they see the reason.
5. Every step is written to the audit log.

**Delete (`candidate.archive`)**
1. Person clicks Delete (level = Needs approval).
2. Request goes up the chain.
3. On approve, the candidate is archived. On reject, nothing changes.

Add and Edit use the same table, but they need the typed-in data stored and replayed after approval. That is more work and more risk, so I recommend building them **after** Export and Delete (Decision 7).

### 4.5 Delete means archive, hidden from everyone

- The button says **Delete**, and it archives.
- Archived candidates are removed from **lists, counts, search, the global search box, exports, reports, pipeline and recruiter figures, for everyone including the admin**.
- The **Archived tab and the Restore button are removed** from the app. The data stays in the database for audit and legal reasons, but there is no screen to bring it back.
- Because you will not be able to undo a mistaken delete from the app, I suggest a **15 second "Undo" bar** right after clicking Delete (and nothing later). Optional (Decision 1).
- What happens if someone adds a candidate whose phone matches an archived one? I recommend **blocking it** with "This number already exists in your records", so a deleted person cannot silently come back as a duplicate (Decision 2).

### 4.6 Safety rules (these must hold)

1. **Cannot give more than you have.** An admin can only grant what they hold themselves (existing rule, kept).
2. **Never lock out the company.** The change is refused if it leaves nobody who can manage access (existing guard, reused).
3. **Segregation of duties stays.** Overrides cannot create someone who both prepares and approves the same payroll, salary or bank change (ADR 0007). Tests will check this.
4. **Changing access is a critical action**: needs two-step sign-in and is written to the audit log (who, what, before, after).
5. **Server enforces everything.** Hiding a button is never the only protection.
6. **Tenant isolation stays.** The new tables get the same row-level security as the rest.
7. **No self-approval**, and approvers must be Allowed for the action themselves.

---

## 5. What you will see (screens)

1. **Access, a person's page: "What this person can do"**
   - Grouped switches: Candidate page, Recruiter name, Date, Salary, Add, Edit, Delete, Export.
   - Each is a 3-way control: **Allowed / Needs approval / Not allowed**, with a note when it differs from the role default.
   - A column picker for the Candidate table.
   - A switch "Can decide requests".
2. **Access, Roles tab: "Role defaults"**
   - Same switches for a whole role (all HRs), without editing the locked built-in role itself.
3. **Requests inbox** (new)
   - "Waiting for me" (approve or reject, with a comment) and "My requests" (status).
   - A badge and a notification when something is waiting.
4. **Candidate page**
   - Buttons appear or disappear per person. Export shows "Ask for approval" when that is the person's level, and the request status afterwards.
   - No Archived tab. Delete in the row menu (when allowed).
5. **Notifications** for new request, approved, rejected.

---

## 6. Files and database changes

**Database** (one migration, `0022`, tested against Postgres before anything goes to `master`):
- New tables: `access_overrides`, `candidate_column_access`, `action_requests`.
- Row-level security on all three, audit hooks like the others.
- A notification type for requests, and a way to freeze the export filters.

**Permissions package (`packages/authz`)**
- New permissions: `access.approve_requests`, and `candidate.archive` (so delete is separate from edit).
- A `level` concept (allow / ask / deny) added to how permissions are resolved.

**API**
- Permission loading merges built-in role grants with overrides (`auth.guard.ts`).
- New endpoints for overrides, column access and requests (list, create, approve, reject, cancel).
- Candidate list, detail, export, report and search honour archived, hidden columns and levels.
- Approver lookup walks the manager chain.

**Web**
- New Access panels, Requests inbox, updated Candidate page and export button.

**Contracts**: new request and override types.

---

## 7. Build order (each step tested before the next)

| Step | What | Result you can see |
|---|---|---|
| 1 | Overrides table, permission merge, API, tests | Nothing visible yet, but the engine works |
| 2 | Admin screens: person page and role defaults | You can switch things per role and per person |
| 3 | Column control, server-side hiding | Each person sees only the columns you chose |
| 4 | Requests: table, approver lookup, inbox, notifications | Approvals work end to end |
| 5 | Export approval and one-time download | "Ask first" export works |
| 6 | Delete as archive, hide archived everywhere, remove Archived tab | Delete behaves as you described |
| 7 (later) | Add and Edit approvals, and a generic switch screen for other modules (leave, payroll, employees) | "Almost everything" becomes controllable |

For every step I will run typecheck, lint, the full API tests against Postgres, add new tests, and check the real screens in the browser as admin, HR and recruiter.

### Risks and how I handle them
- **Access bugs are serious.** A wrong merge could show salaries to the wrong person. Mitigation: tests for every combination of role, override and level, plus a review of the permission-merge code by a stronger model before step 1 is final.
- **Migration on live data.** The company auto-deploys `master` and runs migrations. Mitigation: nothing merged until the migration is tested; the migration only adds tables, so it cannot damage existing data.
- **Existing companies.** After deploy, `platform sync-roles` must run so Company Admin gets the new permissions. Overrides start empty, so nobody's access changes until the admin changes it.
- **Hidden archived data cannot be restored from the app.** Hence the optional Undo.

---

## 8. What is not in this proposal

- Permanent deletion (you ruled it out).
- Copying the reference screenshot's sidebar, theme or data.
- The extra Candidate-page feature you said you would describe later (parked).
- Changing payroll, bank or other critical flows, beyond making sure they cannot be weakened.

---

## 9. What I assumed (please correct if wrong)

1. "Import" means **export**.
2. The hierarchy is the **manager chain already in the app** (each employee's manager), not a new separate org chart.
3. Titles like "CEO" and "Co-founder" are just **roles the admin creates** and gives full power to. No special code for titles.
4. Giving someone approval power is the admin's choice and is separate from giving them the right to do the action.
5. Approvers can only decide things they could do themselves.

---

## 10. Decisions I need from you

Each line has my recommendation. Say "go with your recommendations" or change any.

| # | Question | My recommendation |
|---|---|---|
| 1 | After Delete, show a short **Undo** for 15 seconds? | **Yes.** There is no restore screen afterwards. |
| 2 | Adding a candidate whose phone matches an **archived** one? | **Block it** with "already exists in your records". |
| 3 | Person with several roles: how to combine? | **Most permissive** among roles, then their personal override wins. |
| 4 | Request nobody answers? | **Remind after 48 hours and escalate up one level.** Never approve automatically. |
| 5 | Export approved: how long is the download valid? | **24 hours, one time.** |
| 6 | Approvers: can they approve only what they could do? | **Yes.** |
| 7 | Add and Edit approvals in the first release? | **No. Export and Delete first, Add and Edit next.** |
| 8 | Who may change access settings? | Only people with the existing role-management power, with two-step sign-in. |
| 9 | Which actions get the 3-way control first? | Candidate page items: see page, Recruiter, Date, Salary, Add, Edit, Delete, Export. Other modules later. |

---

## 11. If you say go

I will build steps 1 to 7 in order, one at a time, test each, and tell you in one short message after each step. I will not commit or push anything unless you ask.
