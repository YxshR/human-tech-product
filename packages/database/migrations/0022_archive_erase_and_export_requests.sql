-- 0022: erase archived candidates for good (admin only), and export requests that wait for approval.
--
-- 1. A candidate's stage history is append-only for every role. That must stay true for normal work, but erasing an
--    archived candidate has to remove its history too. The only way in is app.erase_candidate_history(): it checks the
--    transaction's company, that the candidate is archived, and switches the guard off for that one candidate for the
--    rest of the transaction. The application role still has no DELETE on the table.
-- 2. export_requests: a person who may only ask for an export gets a row here; someone above them approves it; the
--    requester then downloads once, within 24 hours of approval.

CREATE FUNCTION app.candidate_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.erasing_candidate', true) = OLD.candidate_id::text THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% on % is not permitted: the table is append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'HT001';
END $$;

DROP TRIGGER trg_candidate_stage_history_append_only ON candidate_stage_history;
CREATE TRIGGER trg_candidate_stage_history_append_only BEFORE UPDATE OR DELETE ON candidate_stage_history
  FOR EACH ROW EXECUTE FUNCTION app.candidate_history_guard();

CREATE FUNCTION app.erase_candidate_history(p_tenant uuid, p_candidate uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_n integer;
BEGIN
  IF p_tenant IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'wrong company for this transaction' USING ERRCODE = 'HT001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.candidates WHERE tenant_id = p_tenant AND id = p_candidate AND archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'only an archived candidate can be erased' USING ERRCODE = 'HT001';
  END IF;
  PERFORM set_config('app.erasing_candidate', p_candidate::text, true);
  DELETE FROM public.candidate_stage_history WHERE tenant_id = p_tenant AND candidate_id = p_candidate;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('app.erasing_candidate', '', true);
  RETURN v_n;
END $$;
GRANT EXECUTE ON FUNCTION app.erase_candidate_history(uuid, uuid) TO humantech_app;

CREATE TABLE export_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  report_key text NOT NULL,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'downloaded')),
  requested_by uuid NOT NULL REFERENCES users(id),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_comment text CHECK (char_length(decision_comment) <= 500),
  approved_until timestamptz,
  export_job_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_export_requests_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT ck_export_request_decision CHECK (
    (status IN ('pending', 'cancelled')) OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CONSTRAINT ck_export_request_approved CHECK (status NOT IN ('approved', 'downloaded') OR approved_until IS NOT NULL)
);
-- One open request per person and report, so a request cannot be spammed.
CREATE UNIQUE INDEX uq_export_request_open ON export_requests (tenant_id, requested_by, report_key) WHERE status = 'pending';
CREATE INDEX ix_export_requests_status ON export_requests (tenant_id, status, created_at DESC);
SELECT app.apply_tenant_rls('export_requests');
