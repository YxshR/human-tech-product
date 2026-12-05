-- 0019_employee_panel.sql
-- The employee panel blueprint:
--   * daily calling: a candidate's skills and qualification, and the outcome of every logged call (for "calls made" reports);
--   * the calling sheet's fields are the company's to shape: a label, order, shown or hidden, required;
--   * incentives, bonuses and rewards move through pending -> eligible -> approved -> paid, with the date they become
--     eligible (90 days after the candidate joined, unless the company changes it) and the placement they are for;
--   * company assets carry an asset tag and, for phones and SIM cards, IMEI, SIM number, carrier and ICCID;
--   * a bank account carries the contact number registered with the bank.
-- Tenant tables are under FORCE ROW LEVEL SECURITY, so a migration cannot rewrite their rows. Nothing here needs to:
-- the earlier earning status 'active' stays valid and reads as "approved".

-- ---- daily calling --------------------------------------------------------------------------------------------------
ALTER TABLE candidates
  ADD COLUMN skills text[] NOT NULL DEFAULT '{}',
  ADD COLUMN qualification text CHECK (char_length(qualification) <= 150);

-- How a logged call went. Calls logged before this column say it in their text ("Call: interested").
ALTER TABLE candidate_activities
  ADD COLUMN call_status text
    CHECK (call_status IN ('not_called', 'no_answer', 'busy', 'switched_off', 'call_back', 'interested', 'not_interested', 'wrong_number'));
CREATE INDEX ix_candidate_activities_calls ON candidate_activities (tenant_id, created_by, created_at) WHERE activity_type = 'call';
CREATE INDEX ix_candidates_creator ON candidates (tenant_id, created_by, created_at DESC);

-- What the company has decided about each field of the calling sheet. A row exists only once something was changed:
-- no row means the built-in label, shown, optional, in the built-in order. Keys are stable ("roleTitle", or
-- "cf:<key>" for a custom field), so renaming a label never loses a value.
CREATE TABLE candidate_field_settings (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  field_key text NOT NULL CHECK (field_key ~ '^(cf:)?[a-zA-Z][a-zA-Z0-9_]{1,40}$'),
  label text CHECK (char_length(label) BETWEEN 1 AND 60),
  visible boolean NOT NULL DEFAULT true,
  required boolean NOT NULL DEFAULT false,
  position integer CHECK (position BETWEEN 0 AND 999),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, field_key)
);
CREATE TRIGGER trg_candidate_field_settings_touch BEFORE UPDATE ON candidate_field_settings FOR EACH ROW EXECUTE FUNCTION app.touch_row();
SELECT app.apply_tenant_rls('candidate_field_settings');

-- ---- earnings ledger ------------------------------------------------------------------------------------------------
-- How long after a candidate joins their incentive becomes eligible for approval.
ALTER TABLE tenants ADD COLUMN incentive_eligibility_days smallint NOT NULL DEFAULT 90 CHECK (incentive_eligibility_days BETWEEN 0 AND 730);

-- pending: recorded, waiting for its eligibility date or for approval ("eligible" is pending whose date has come);
-- active: approved by the company; paid: the company has said it was paid; void: a mistake, with a reason.
ALTER TABLE recruiter_earnings
  DROP CONSTRAINT recruiter_earnings_status_check,
  ADD CONSTRAINT ck_recruiter_earning_status CHECK (status IN ('pending', 'active', 'paid', 'void')),
  ADD COLUMN candidate_id uuid,
  ADD COLUMN eligible_on date,
  ADD COLUMN approved_by uuid REFERENCES users(id),
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN paid_on date,
  ADD COLUMN paid_by uuid REFERENCES users(id),
  ADD CONSTRAINT fk_recruiter_earning_candidate FOREIGN KEY (tenant_id, candidate_id) REFERENCES candidates (tenant_id, id),
  ADD CONSTRAINT ck_recruiter_earning_paid CHECK (status <> 'paid' OR paid_on IS NOT NULL),
  ADD CONSTRAINT ck_recruiter_earning_pending CHECK (status <> 'pending' OR eligible_on IS NOT NULL);
-- One live entry of each kind per placement, so an incentive cannot be recorded twice for the same joining.
CREATE UNIQUE INDEX uq_recruiter_earning_placement ON recruiter_earnings (tenant_id, candidate_id, kind) WHERE candidate_id IS NOT NULL AND status <> 'void';

-- ---- profile --------------------------------------------------------------------------------------------------------
ALTER TABLE employee_assets
  ADD COLUMN asset_tag text CHECK (char_length(asset_tag) <= 60),
  ADD COLUMN imei text CHECK (imei ~ '^[0-9]{14,16}$'),
  ADD COLUMN sim_number text CHECK (sim_number ~ '^\+?[0-9]{6,15}$'),
  ADD COLUMN sim_carrier text CHECK (char_length(sim_carrier) <= 60),
  ADD COLUMN iccid text CHECK (iccid ~ '^[0-9]{18,22}$');

ALTER TABLE employee_bank_details ADD COLUMN contact_phone text CHECK (contact_phone ~ '^\+?[0-9]{6,15}$');

-- ---- job descriptions -----------------------------------------------------------------------------------------------
-- The qualification a job asks for, beside its skills and experience.
ALTER TABLE job_requirements ADD COLUMN qualification text CHECK (char_length(qualification) <= 300);

-- ---- assets: how many (chargers, access cards) -------------------------------------------------------------------------
ALTER TABLE employee_assets ADD COLUMN quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 999);

-- ---- tasks given by someone else ------------------------------------------------------------------------------------
-- A task is still owned by the person who has to do it. When a manager or HR gave it to them, who and when is kept:
-- the owner can finish it but not delete it, and the giver sees whether it is done.
ALTER TABLE user_tasks
  ADD COLUMN assigned_by uuid REFERENCES users(id),
  ADD COLUMN assigned_at timestamptz,
  ADD CONSTRAINT ck_user_task_assignment CHECK ((assigned_by IS NULL) = (assigned_at IS NULL));
CREATE INDEX ix_user_tasks_assigner ON user_tasks (tenant_id, assigned_by, created_at DESC) WHERE assigned_by IS NOT NULL;

INSERT INTO permissions (permission_key, domain, description, sensitivity) VALUES
  ('task.assign', 'task', 'Give tasks to other people and see whether they are done', 'normal')
ON CONFLICT (permission_key) DO NOTHING;

-- The company changes its own incentive eligibility period (Workspace -> Earnings).
GRANT UPDATE (incentive_eligibility_days) ON tenants TO humantech_app;

-- =====================================================================================================================
-- The admin panel's side of the same work.
-- =====================================================================================================================

-- ---- calling sheet: two column presets the administrator owns -----------------------------------------------------------
-- NULL means "the built-in default for this field". in_table: a column of the Daily calling table for someone who has
-- not chosen their own columns. in_pipeline: a column of My candidates.
ALTER TABLE candidate_field_settings ADD COLUMN in_table boolean, ADD COLUMN in_pipeline boolean;

-- ---- incentive policy: a fixed amount for every closure ----------------------------------------------------------------
-- When switched on, a candidate who joins on or after effective_from gets a pending incentive for their recruiter,
-- eligible after the company's eligibility period. A person still approves it; nothing here pays anyone.
CREATE TABLE recruiter_incentive_policy (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  enabled boolean NOT NULL DEFAULT false,
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  applies_to text NOT NULL DEFAULT 'client' CHECK (applies_to IN ('client', 'in_house', 'both')),
  effective_from date NOT NULL,
  -- The last joining date the policy covers; NULL means until it is switched off.
  effective_to date CHECK (effective_to IS NULL OR effective_to >= effective_from),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_recruiter_incentive_policy_touch BEFORE UPDATE ON recruiter_incentive_policy FOR EACH ROW EXECUTE FUNCTION app.touch_row();
SELECT app.apply_tenant_rls('recruiter_incentive_policy');
-- Where an entry came from: typed in by a person, or made by the policy when a candidate joined.
ALTER TABLE recruiter_earnings ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'policy', 'task', 'rule'));

-- ---- given tasks: progress, a finishing note, and cancelling with a reason ---------------------------------------------
ALTER TABLE user_tasks
  ADD COLUMN started_at timestamptz,
  ADD COLUMN completion_note text CHECK (char_length(completion_note) <= 1000),
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN cancelled_by uuid REFERENCES users(id),
  ADD COLUMN cancel_reason text CHECK (char_length(cancel_reason) BETWEEN 1 AND 300),
  ADD CONSTRAINT ck_user_task_cancel CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL)),
  ADD CONSTRAINT ck_user_task_end CHECK (cancelled_at IS NULL OR completed_at IS NULL);
INSERT INTO permissions (permission_key, domain, description, sensitivity) VALUES
  ('task.manage_all', 'task', 'See, change and cancel every task given in the company', 'normal')
ON CONFLICT (permission_key) DO NOTHING;

-- ---- notifications an administrator writes ------------------------------------------------------------------------------
-- event_key set: the company's own wording for one kind of automatic notification. event_key NULL: a saved message
-- to send by hand.
CREATE TABLE notification_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  event_key text CHECK (char_length(event_key) <= 80),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 150),
  body text CHECK (char_length(body) <= 1000),
  active boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_notification_templates_tenant_id UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX uq_notification_template_event ON notification_templates (tenant_id, event_key) WHERE event_key IS NOT NULL;
CREATE TRIGGER trg_notification_templates_touch BEFORE UPDATE ON notification_templates FOR EACH ROW EXECUTE FUNCTION app.touch_row();
SELECT app.apply_tenant_rls('notification_templates');

-- Every message sent by hand: who sent it, to which group, and how many people it reached.
CREATE TABLE notification_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  sent_by uuid NOT NULL REFERENCES users(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 150),
  body text CHECK (char_length(body) <= 1000),
  audience jsonb NOT NULL,
  recipient_count integer NOT NULL CHECK (recipient_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_notification_broadcasts ON notification_broadcasts (tenant_id, created_at DESC);
SELECT app.apply_tenant_rls('notification_broadcasts');

-- ---- assets: second IMEI of a dual-SIM phone, and what came with the item ----------------------------------------------
ALTER TABLE employee_assets
  ADD COLUMN imei2 text CHECK (imei2 ~ '^[0-9]{14,16}$'),
  ADD COLUMN accessories text CHECK (char_length(accessories) <= 200);

-- ---- who may give tasks to whom ---------------------------------------------------------------------------------------
-- One row per role the company has changed; a role with no row follows the built-in rule for it.
-- reach: who the role can reach at all (everyone, the people in its branches, its own team, nobody).
-- up_to: how senior the other person may be (anyone, the same level or below, only below).
CREATE TABLE task_assign_rules (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  role_key text NOT NULL CHECK (role_key ~ '^[a-z_]+$'),
  reach text NOT NULL CHECK (reach IN ('everyone', 'branch', 'team', 'none')),
  up_to text NOT NULL CHECK (up_to IN ('anyone', 'same_or_below', 'below')),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, role_key)
);
CREATE TRIGGER trg_task_assign_rules_touch BEFORE UPDATE ON task_assign_rules FOR EACH ROW EXECUTE FUNCTION app.touch_row();
SELECT app.apply_tenant_rls('task_assign_rules');

INSERT INTO permissions (permission_key, domain, description, sensitivity) VALUES
  ('task.manage_rules', 'task', 'Decide which roles can give tasks, and to whom', 'normal'),
  ('candidate.correct_call', 'candidate', 'Correct the time of a logged call, with a reason', 'normal')
ON CONFLICT (permission_key) DO NOTHING;

-- ---- correcting the time of a logged call -----------------------------------------------------------------------------
-- The time a call was logged is taken by the system. An authorised person may correct it; the first time is kept.
ALTER TABLE candidate_activities
  ADD COLUMN original_created_at timestamptz,
  ADD COLUMN time_corrected_at timestamptz,
  ADD COLUMN time_corrected_by uuid REFERENCES users(id);

-- ---- notices about personal data ---------------------------------------------------------------------------------------
-- The company's own wording, shown where candidate details are entered and where employees upload their papers.
CREATE TABLE privacy_notices (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  candidate_notice text CHECK (char_length(candidate_notice) <= 2000),
  document_notice text CHECK (char_length(document_notice) <= 2000),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_privacy_notices_touch BEFORE UPDATE ON privacy_notices FOR EACH ROW EXECUTE FUNCTION app.touch_row();
SELECT app.apply_tenant_rls('privacy_notices');

-- When the recruiter recorded that the candidate was told the notice and agreed.
ALTER TABLE candidates
  ADD COLUMN consent_at timestamptz,
  ADD COLUMN consent_by uuid REFERENCES users(id);

-- ---- tasks: about an employee, a file handed in with the finish, a bonus for doing it ----------------------------------
ALTER TABLE stored_files DROP CONSTRAINT stored_files_purpose_check,
  ADD CONSTRAINT stored_files_purpose_check CHECK (purpose IN
    ('employee_document', 'candidate_document', 'payslip', 'import_source', 'import_result', 'export_result', 'branding', 'task_attachment'));
ALTER TABLE user_tasks
  ADD COLUMN employee_id uuid,
  ADD COLUMN completion_file_id uuid,
  ADD COLUMN bonus_amount numeric(14, 2) CHECK (bonus_amount > 0),
  ADD CONSTRAINT fk_user_task_employee FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id),
  ADD CONSTRAINT fk_user_task_file FOREIGN KEY (tenant_id, completion_file_id) REFERENCES stored_files (tenant_id, id);

-- ---- a team (department) has a lead ------------------------------------------------------------------------------------
ALTER TABLE departments
  ADD COLUMN lead_employee_id uuid,
  ADD CONSTRAINT fk_department_lead FOREIGN KEY (tenant_id, lead_employee_id) REFERENCES employees (tenant_id, id);

-- ---- the incentive policy is a draft, live, or retired -----------------------------------------------------------------
ALTER TABLE recruiter_incentive_policy
  ADD COLUMN status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  ADD CONSTRAINT ck_incentive_policy_live CHECK (enabled = (status = 'active'));

-- ---- bonus and reward rules: reach a number of closures in a period and an entry is recorded ---------------------------
CREATE TABLE recruiter_reward_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  kind text NOT NULL DEFAULT 'reward' CHECK (kind IN ('bonus', 'reward')),
  period text NOT NULL CHECK (period IN ('month', 'quarter', 'half_year', 'year')),
  threshold integer NOT NULL CHECK (threshold BETWEEN 1 AND 10000),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  effective_from date NOT NULL,
  created_by uuid REFERENCES users(id),
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_recruiter_reward_rules_tenant_id UNIQUE (tenant_id, id)
);
CREATE TRIGGER trg_recruiter_reward_rules_touch BEFORE UPDATE ON recruiter_reward_rules FOR EACH ROW EXECUTE FUNCTION app.touch_row();
SELECT app.apply_tenant_rls('recruiter_reward_rules');

-- Where a ledger entry came from when a task or a rule made it. One live entry per task, and per person, rule and period.
ALTER TABLE recruiter_earnings
  ADD COLUMN task_id uuid,
  ADD COLUMN rule_id uuid,
  ADD COLUMN period_start date,
  ADD CONSTRAINT fk_recruiter_earning_task FOREIGN KEY (tenant_id, task_id) REFERENCES user_tasks (tenant_id, id),
  ADD CONSTRAINT fk_recruiter_earning_rule FOREIGN KEY (tenant_id, rule_id) REFERENCES recruiter_reward_rules (tenant_id, id);
CREATE UNIQUE INDEX uq_recruiter_earning_task ON recruiter_earnings (tenant_id, task_id) WHERE task_id IS NOT NULL AND status <> 'void';
CREATE UNIQUE INDEX uq_recruiter_earning_rule ON recruiter_earnings (tenant_id, user_id, rule_id, period_start) WHERE rule_id IS NOT NULL AND status <> 'void';

-- ---- a placed person who left: the incentive needs them to stay for the whole eligibility period -----------------------
ALTER TABLE candidates
  ADD COLUMN left_on date,
  ADD COLUMN left_reason text CHECK (char_length(left_reason) BETWEEN 1 AND 300),
  ADD CONSTRAINT ck_candidate_left CHECK ((left_on IS NULL) = (left_reason IS NULL));

-- ---- custom fields: which ones the search box looks in, and which ones can be filtered on ------------------------------
ALTER TABLE custom_field_definitions
  ADD COLUMN searchable boolean NOT NULL DEFAULT false,
  ADD COLUMN filterable boolean NOT NULL DEFAULT false;

-- ---- job descriptions: the salary on offer as numbers, beside the free-text budget -------------------------------------
ALTER TABLE job_requirements
  ADD COLUMN salary_min numeric(14, 2) CHECK (salary_min >= 0),
  ADD COLUMN salary_max numeric(14, 2) CHECK (salary_max >= 0),
  ADD COLUMN salary_period text CHECK (salary_period IN ('month', 'year')),
  ADD CONSTRAINT ck_job_salary_range CHECK (salary_max IS NULL OR salary_min IS NULL OR salary_max >= salary_min),
  ADD CONSTRAINT ck_job_salary_period CHECK ((salary_min IS NULL AND salary_max IS NULL) OR salary_period IS NOT NULL);

-- ---- assets: when an item is due back, and when a SIM was switched off --------------------------------------------------
ALTER TABLE employee_assets
  ADD COLUMN due_back_on date,
  ADD COLUMN sim_deactivated_on date,
  ADD CONSTRAINT ck_employee_asset_due CHECK (due_back_on IS NULL OR due_back_on >= issued_on),
  ADD CONSTRAINT ck_employee_asset_sim_off CHECK (sim_deactivated_on IS NULL OR sim_deactivated_on >= issued_on);

-- ---- documents: HR can turn one down, with a note for the employee -----------------------------------------------------
ALTER TABLE employee_documents
  ADD COLUMN rejected_at timestamptz,
  ADD COLUMN rejected_by uuid REFERENCES users(id),
  ADD COLUMN review_note text CHECK (char_length(review_note) <= 500),
  ADD CONSTRAINT ck_employee_document_review CHECK (verified_at IS NULL OR rejected_at IS NULL);

-- ---- notifications: e-mail as well, and sending later ------------------------------------------------------------------
ALTER TABLE notification_templates ADD COLUMN email boolean NOT NULL DEFAULT false;
-- A message can be set to go out later and be called off before it does, so its row is no longer write-once.
ALTER TABLE notification_broadcasts
  ADD COLUMN email boolean NOT NULL DEFAULT false,
  ADD COLUMN send_at timestamptz,
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN cancelled_by uuid REFERENCES users(id),
  ADD COLUMN recipient_user_ids uuid[] NOT NULL DEFAULT '{}';

-- ---- the candidates screen: the languages a candidate speaks ---------------------------------------------------------
ALTER TABLE candidates ADD COLUMN languages text[] NOT NULL DEFAULT '{}';

-- ---- candidates: one stored form per Indian mobile number (+91 and ten digits), as the API now saves it ---------------
-- The duplicate check compares this column, so "9876543210" and "+919876543210" were two different people before.
UPDATE candidates SET phone_normalized = '+91' || phone_normalized WHERE phone_normalized ~ '^[6-9][0-9]{9}$';
UPDATE candidates SET phone_normalized = '+91' || substr(phone_normalized, 2) WHERE phone_normalized ~ '^0[6-9][0-9]{9}$';
UPDATE candidates SET phone_normalized = '+' || phone_normalized WHERE phone_normalized ~ '^91[6-9][0-9]{9}$';
