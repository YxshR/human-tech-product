-- 0016_recruiter_panel.sql
-- What a recruiter works with every day, and the profile details every employee keeps:
--   * job descriptions (text, skills, experience, budget) on job requirements;
--   * the daily-calling outcome of a candidate, kept apart from the pipeline stage;
--   * interviews and their schedule;
--   * monthly closure targets, and incentives / bonuses / rewards earned (entered by the company, outside payroll);
--   * personal to-dos ("My tasks");
--   * parents' details, office phone, company assets with the employee's undertaking, education and previous employment.

-- ---- job descriptions -----------------------------------------------------------------------------------------------
ALTER TABLE job_requirements
  ADD COLUMN description text CHECK (char_length(description) <= 20000),
  ADD COLUMN skills text[] NOT NULL DEFAULT '{}',
  ADD COLUMN experience_min_months integer CHECK (experience_min_months >= 0),
  ADD COLUMN experience_max_months integer CHECK (experience_max_months >= 0),
  ADD COLUMN budget text CHECK (char_length(budget) <= 100),
  ADD CONSTRAINT ck_job_experience_range CHECK (experience_max_months IS NULL OR experience_min_months IS NULL OR experience_max_months >= experience_min_months);

-- ---- daily calling --------------------------------------------------------------------------------------------------
-- The outcome of the last call. It never moves the pipeline stage by itself: "interested" is what a recruiter
-- picks up into their pipeline.
ALTER TABLE candidates
  ADD COLUMN call_status text NOT NULL DEFAULT 'not_called'
    CHECK (call_status IN ('not_called', 'no_answer', 'busy', 'switched_off', 'call_back', 'interested', 'not_interested', 'wrong_number')),
  ADD COLUMN last_called_at timestamptz,
  ADD COLUMN last_called_by uuid REFERENCES users(id);
CREATE INDEX ix_candidates_recruiter_call ON candidates (tenant_id, recruiter_user_id, call_status) WHERE archived_at IS NULL;

-- ---- interviews -----------------------------------------------------------------------------------------------------
CREATE TABLE candidate_interviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  candidate_id uuid NOT NULL,
  job_requirement_id uuid,
  round_name text NOT NULL CHECK (char_length(round_name) BETWEEN 1 AND 80),
  scheduled_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 5 AND 600),
  mode text NOT NULL DEFAULT 'video' CHECK (mode IN ('video', 'phone', 'in_person')),
  location text CHECK (char_length(location) <= 500),
  interviewer text CHECK (char_length(interviewer) <= 200),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled', 'no_show')),
  outcome text CHECK (outcome IN ('selected', 'rejected', 'on_hold', 'next_round')),
  feedback text CHECK (char_length(feedback) <= 4000),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_candidate_interviews_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_interview_candidate FOREIGN KEY (tenant_id, candidate_id) REFERENCES candidates (tenant_id, id),
  CONSTRAINT fk_interview_job FOREIGN KEY (tenant_id, job_requirement_id) REFERENCES job_requirements (tenant_id, id),
  CONSTRAINT ck_interview_outcome CHECK (outcome IS NULL OR status = 'completed')
);
CREATE INDEX ix_candidate_interviews_time ON candidate_interviews (tenant_id, scheduled_at);
CREATE INDEX ix_candidate_interviews_candidate ON candidate_interviews (tenant_id, candidate_id, scheduled_at);
CREATE TRIGGER trg_candidate_interviews_touch BEFORE UPDATE ON candidate_interviews FOR EACH ROW EXECUTE FUNCTION app.touch_row();

-- ---- targets and earnings -------------------------------------------------------------------------------------------
-- Only monthly targets are stored: a quarter, half-year or year is the sum of its months, so they can never disagree.
CREATE TABLE recruiter_targets (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL,
  month date NOT NULL CHECK (month = date_trunc('month', month)::date),
  target_closures integer NOT NULL CHECK (target_closures BETWEEN 0 AND 10000),
  set_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, month),
  CONSTRAINT fk_recruiter_target_member FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships (tenant_id, user_id)
);
CREATE TRIGGER trg_recruiter_targets_touch BEFORE UPDATE ON recruiter_targets FOR EACH ROW EXECUTE FUNCTION app.touch_row();

-- Incentives, bonuses and rewards a recruiter has earned. Recorded by the company for visibility; not part of payroll.
-- Never deleted: a mistake is voided with a reason.
CREATE TABLE recruiter_earnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('incentive', 'bonus', 'reward')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  currency char(3) NOT NULL DEFAULT 'INR',
  earned_on date NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 150),
  note text CHECK (char_length(note) <= 1000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  void_reason text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_recruiter_earnings_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_recruiter_earning_member FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships (tenant_id, user_id),
  CONSTRAINT ck_recruiter_earning_void CHECK (status <> 'void' OR void_reason IS NOT NULL)
);
CREATE INDEX ix_recruiter_earnings_user ON recruiter_earnings (tenant_id, user_id, earned_on);

-- ---- my tasks -------------------------------------------------------------------------------------------------------
CREATE TABLE user_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  owner_user_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  notes text CHECK (char_length(notes) <= 2000),
  due_at timestamptz,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  candidate_id uuid,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_tasks_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_user_task_owner FOREIGN KEY (tenant_id, owner_user_id) REFERENCES tenant_memberships (tenant_id, user_id),
  CONSTRAINT fk_user_task_candidate FOREIGN KEY (tenant_id, candidate_id) REFERENCES candidates (tenant_id, id)
);
CREATE INDEX ix_user_tasks_owner ON user_tasks (tenant_id, owner_user_id, completed_at, due_at);

-- ---- employee profile -----------------------------------------------------------------------------------------------
ALTER TABLE employee_personal_details
  ADD COLUMN father_name text CHECK (char_length(father_name) <= 100),
  ADD COLUMN father_phone text CHECK (father_phone ~ '^\+?[0-9]{6,15}$'),
  ADD COLUMN mother_name text CHECK (char_length(mother_name) <= 100),
  ADD COLUMN mother_phone text CHECK (mother_phone ~ '^\+?[0-9]{6,15}$');

ALTER TABLE employees ADD COLUMN office_phone text CHECK (office_phone ~ '^\+?[0-9]{6,15}$');

-- Company property in an employee's hands. The employee confirms receipt (the undertaking) themselves.
CREATE TABLE employee_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  employee_id uuid NOT NULL,
  asset_type text NOT NULL CHECK (asset_type IN
    ('laptop', 'desktop', 'mobile_phone', 'sim_card', 'charger', 'headset', 'monitor', 'id_card', 'access_card', 'other')),
  description text CHECK (char_length(description) <= 200),
  serial_number text CHECK (char_length(serial_number) <= 100),
  issued_on date NOT NULL,
  condition_on_issue text CHECK (char_length(condition_on_issue) <= 200),
  returned_on date,
  condition_on_return text CHECK (char_length(condition_on_return) <= 200),
  acknowledged_at timestamptz,
  acknowledged_by uuid REFERENCES users(id),
  issued_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_employee_assets_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_employee_asset_employee FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id),
  CONSTRAINT ck_employee_asset_dates CHECK (returned_on IS NULL OR returned_on >= issued_on)
);
CREATE INDEX ix_employee_assets_employee ON employee_assets (tenant_id, employee_id, issued_on DESC);

CREATE TABLE employee_education (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  employee_id uuid NOT NULL,
  level text NOT NULL CHECK (level IN
    ('class_10', 'class_12', 'diploma', 'graduation', 'post_graduation', 'doctorate', 'certification', 'other')),
  qualification text NOT NULL CHECK (char_length(qualification) BETWEEN 1 AND 150),
  institution text NOT NULL CHECK (char_length(institution) BETWEEN 1 AND 200),
  board_university text CHECK (char_length(board_university) <= 200),
  year_of_passing integer CHECK (year_of_passing BETWEEN 1950 AND 2100),
  score text CHECK (char_length(score) <= 30),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_employee_education_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_employee_education_employee FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id)
);
CREATE INDEX ix_employee_education_employee ON employee_education (tenant_id, employee_id);

CREATE TABLE employee_previous_employment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  employee_id uuid NOT NULL,
  employer_name text NOT NULL CHECK (char_length(employer_name) BETWEEN 1 AND 200),
  designation text CHECK (char_length(designation) <= 120),
  from_date date NOT NULL,
  to_date date NOT NULL,
  reason_for_leaving text CHECK (char_length(reason_for_leaving) <= 500),
  reference_name text CHECK (char_length(reference_name) <= 100),
  reference_phone text CHECK (reference_phone ~ '^\+?[0-9]{6,15}$'),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_employee_prev_employment_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT fk_employee_prev_employment_employee FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id),
  CONSTRAINT ck_employee_prev_employment_dates CHECK (to_date >= from_date)
);
CREATE INDEX ix_employee_prev_employment_employee ON employee_previous_employment (tenant_id, employee_id);

-- A certificate or relieving letter can belong to one education or employment entry.
ALTER TABLE employee_documents
  ADD COLUMN education_id uuid,
  ADD COLUMN previous_employment_id uuid,
  ADD CONSTRAINT fk_employee_document_education FOREIGN KEY (tenant_id, education_id) REFERENCES employee_education (tenant_id, id),
  ADD CONSTRAINT fk_employee_document_prev_employment FOREIGN KEY (tenant_id, previous_employment_id) REFERENCES employee_previous_employment (tenant_id, id),
  ADD CONSTRAINT ck_employee_document_single_link CHECK (education_id IS NULL OR previous_employment_id IS NULL);

-- ---- change your own password ---------------------------------------------------------------------------------------
-- The API checks the current password first. The function only ever changes the password of the user the
-- transaction is running as, so it cannot be used on someone else's account.
CREATE FUNCTION app.password_change(p_user_id uuid, p_password_hash text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_user_id IS NULL OR current_setting('app.user_id', true) IS DISTINCT FROM p_user_id::text THEN
    RAISE EXCEPTION 'a password can only be changed by its owner' USING ERRCODE = 'HT003';
  END IF;
  UPDATE public.user_credentials
     SET password_hash = p_password_hash, failed_attempts = 0, locked_until = NULL, password_set_at = now()
   WHERE user_credentials.user_id = p_user_id;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION app.password_change(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.password_change(uuid, text) TO humantech_app;

-- ---- isolation ------------------------------------------------------------------------------------------------------
SELECT app.apply_tenant_rls('candidate_interviews');
SELECT app.apply_tenant_rls('recruiter_targets');
SELECT app.apply_tenant_rls('recruiter_earnings');
SELECT app.apply_tenant_rls('user_tasks');
SELECT app.apply_tenant_rls('employee_assets');
SELECT app.apply_tenant_rls('employee_education');
SELECT app.apply_tenant_rls('employee_previous_employment');

INSERT INTO permissions (permission_key, domain, description, sensitivity) VALUES
  ('recruiter.read_performance', 'recruiter', 'See every recruiter''s targets, closures and earnings', 'sensitive'),
  ('recruiter.manage_performance', 'recruiter', 'Set recruiter targets and record incentives, bonuses and rewards', 'sensitive'),
  ('asset.manage', 'asset', 'Issue and take back company assets', 'normal'),
  ('task.manage_own', 'task', 'Keep a personal task list', 'normal'),
  ('profile.update_own_background', 'profile', 'Add your own education and previous employment', 'normal'),
  ('document.upload_own', 'document', 'Upload documents to your own profile', 'normal')
ON CONFLICT (permission_key) DO NOTHING;
