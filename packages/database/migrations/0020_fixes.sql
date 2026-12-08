-- 0020: fixes found in a review of the schema and the API.

-- ---- candidates: the +91 phone backfill that 0019 meant to do ----------------------------------------------------------
-- 0019 updated candidates without a company context. candidates is under FORCE row-level security, which binds the owner
-- role too, so those statements matched no rows and old candidates kept "9876543210" next to new "+919876543210": the
-- duplicate check then missed the same person. Here each company is visited in turn. (tenants is not FORCE RLS, so the
-- owner running migrations can list every company.)
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT id FROM public.tenants LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE public.candidates SET phone_normalized = CASE
        WHEN phone_normalized ~ '^[6-9][0-9]{9}$'    THEN '+91' || phone_normalized
        WHEN phone_normalized ~ '^0[6-9][0-9]{9}$'   THEN '+91' || substr(phone_normalized, 2)
        ELSE '+' || phone_normalized END
     WHERE tenant_id = t.id AND phone_normalized ~ '^(0?[6-9][0-9]{9}|91[6-9][0-9]{9})$';
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;

-- ---- exits: cancelling one puts the person back where they were ---------------------------------------------------------
-- Starting an exit sets the employee to on_notice; cancelling it used to set "active" whatever they were before, so
-- someone on probation came back confirmed.
ALTER TABLE employee_exits ADD COLUMN previous_employment_status text
  CHECK (previous_employment_status IN ('onboarding', 'active', 'probation', 'on_notice'));

-- ---- leave: the year-end lapse no longer fails the whole company --------------------------------------------------------
-- The lapse is worked out from the balance on 31 December, but the overdraw guard checks it against every transaction,
-- leave already approved for January included. With 10 days at year end, a cap of 5 and 8 days approved for January,
-- the lapse of 5 looked like an overdraw (10 - 8 - 5 < 0), and that one employee made the whole year-end run fail.
-- Now a lapse never takes more than the balance can give up: here 2 days lapse (10 - 8 - 2 = 0), the approved January
-- leave stays covered, and nobody's balance goes below what their leave type allows.
CREATE OR REPLACE FUNCTION app.expire_leave(p_year integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_n integer; v_end date := make_date(p_year, 12, 31);
BEGIN
  IF app.current_tenant_id() IS NULL THEN RAISE EXCEPTION 'tenant context required' USING ERRCODE = '42501'; END IF;
  INSERT INTO leave_balance_transactions
    (tenant_id, employee_id, leave_type_id, transaction_type, days_delta, effective_date, reason, idempotency_key, actor_user_id)
  SELECT x.tenant_id, x.employee_id, x.leave_type_id, 'expiry', -x.days, v_end,
         'Year-end lapse beyond carry-forward cap', 'expiry:' || x.employee_id || ':' || x.leave_type_id || ':' || p_year, app.current_user_id()
    FROM (
      SELECT b.tenant_id, b.employee_id, b.leave_type_id,
             LEAST(b.bal - p.carry_forward_max_days, b.total + COALESCE(t.max_negative_days, 0)) AS days
        FROM (
          SELECT tenant_id, employee_id, leave_type_id,
                 SUM(days_delta) FILTER (WHERE effective_date <= v_end) AS bal, SUM(days_delta) AS total
            FROM leave_balance_transactions
           WHERE tenant_id = app.current_tenant_id()
           GROUP BY 1, 2, 3
        ) b
        JOIN leave_policies p ON p.tenant_id = b.tenant_id AND p.leave_type_id = b.leave_type_id AND p.status = 'active'
             AND v_end BETWEEN p.effective_from AND COALESCE(p.effective_to, 'infinity'::date)
        JOIN leave_types t ON t.tenant_id = b.tenant_id AND t.id = b.leave_type_id
       WHERE b.bal > p.carry_forward_max_days
    ) x
   WHERE x.days > 0
  ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- ---- indexes for lists that had none to use ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_employee_documents_employee ON employee_documents (tenant_id, employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_candidate_documents_candidate ON candidate_documents (tenant_id, candidate_id);
CREATE INDEX IF NOT EXISTS ix_candidate_interviews_creator ON candidate_interviews (tenant_id, created_by, created_at);
CREATE INDEX IF NOT EXISTS ix_employees_tenant_status ON employees (tenant_id, employment_status, employee_number);
