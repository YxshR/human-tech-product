-- Customize becomes a metered plan: at sign-up the company says how many employees and branches it needs and the
-- monthly price follows from that. The size and the price are kept on the company's subscription, not on the shared
-- plan row, so every Customize company can have its own.
ALTER TABLE subscriptions
  ADD COLUMN branch_limit_override integer CHECK (branch_limit_override > 0),
  ADD COLUMN monthly_price_override numeric(12, 2) CHECK (monthly_price_override >= 0);

-- Same as the four-argument function of 0014 (which it calls, so there is still one place that builds a company),
-- then records the chosen size. The price is worked out by the API from the published rates and passed in: this
-- function is only executable by the runtime role, never by a company's own SQL.
CREATE FUNCTION app.create_company_for_user(p_user_id uuid, p_company_name text, p_plan_code text, p_roles jsonb,
                                            p_employee_limit integer, p_branch_limit integer, p_monthly_price numeric)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid;
BEGIN
  IF p_plan_code = 'customize' THEN
    IF p_employee_limit IS NULL OR p_employee_limit NOT BETWEEN 10 AND 5000
       OR p_branch_limit IS NULL OR p_branch_limit NOT BETWEEN 1 AND 200
       OR p_monthly_price IS NULL OR p_monthly_price <= 0 THEN
      RAISE EXCEPTION 'a Customize plan needs 10-5000 employees, 1-200 branches and a price' USING ERRCODE = 'HT003';
    END IF;
  ELSIF p_employee_limit IS NOT NULL OR p_branch_limit IS NOT NULL OR p_monthly_price IS NOT NULL THEN
    RAISE EXCEPTION 'only the Customize plan is sized' USING ERRCODE = 'HT003';
  END IF;

  v_tenant := app.create_company_for_user(p_user_id, p_company_name, p_plan_code, p_roles);

  IF p_plan_code = 'customize' THEN
    -- The inner call left app.tenant_id set to the new company for this transaction, so this passes row-level security.
    UPDATE public.subscriptions
       SET employee_limit_override = p_employee_limit, branch_limit_override = p_branch_limit, monthly_price_override = p_monthly_price
     WHERE tenant_id = v_tenant;
  END IF;
  RETURN v_tenant;
END $$;
REVOKE ALL ON FUNCTION app.create_company_for_user(uuid, text, text, jsonb, integer, integer, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_company_for_user(uuid, text, text, jsonb, integer, integer, numeric) TO humantech_app;
