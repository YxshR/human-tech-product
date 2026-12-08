-- 0021: the two-step functions act only for the signed-in person.
--
-- 0018's functions took any user id: the API always passed the caller's own, but nothing in the database held it to that.
-- Now each one refuses unless the id is the user set for the transaction (app.user_id, which the API sets from the
-- verified sign-in), so a bug or an injected call elsewhere in the application cannot read, reset or switch off someone
-- else's second factor.

CREATE OR REPLACE FUNCTION app.totp_assert_self(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_user_id IS NULL OR p_user_id IS DISTINCT FROM app.current_user_id() THEN
    RAISE EXCEPTION 'two-step sign-in can only be used for your own account' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.totp_get(p_user_id uuid)
RETURNS TABLE (secret_sealed text, enabled boolean, last_step bigint, locked boolean)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM app.totp_assert_self(p_user_id);
  RETURN QUERY
    SELECT t.secret_sealed, t.enabled_at IS NOT NULL, t.last_step, COALESCE(t.locked_until > now(), false)
      FROM public.user_totp t WHERE t.user_id = p_user_id;
END $$;

CREATE OR REPLACE FUNCTION app.totp_begin(p_user_id uuid, p_secret_sealed text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM app.totp_assert_self(p_user_id);
  IF EXISTS (SELECT 1 FROM public.user_totp WHERE user_id = p_user_id AND enabled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'two-step sign-in is already on' USING ERRCODE = 'HT003';
  END IF;
  INSERT INTO public.user_totp (user_id, secret_sealed) VALUES (p_user_id, p_secret_sealed)
  ON CONFLICT (user_id) DO UPDATE SET secret_sealed = EXCLUDED.secret_sealed, last_step = 0, failed_attempts = 0, locked_until = NULL, created_at = now();
END $$;

CREATE OR REPLACE FUNCTION app.totp_record(p_user_id uuid, p_step bigint, p_ok boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM app.totp_assert_self(p_user_id);
  IF p_ok THEN
    UPDATE public.user_totp
       SET last_step = p_step, failed_attempts = 0, locked_until = NULL, enabled_at = COALESCE(enabled_at, now())
     WHERE user_id = p_user_id AND last_step < p_step AND COALESCE(locked_until, '-infinity') <= now();
    RETURN FOUND;
  END IF;
  UPDATE public.user_totp
     SET locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END,
         failed_attempts = CASE WHEN failed_attempts + 1 >= 5 THEN 0 ELSE failed_attempts + 1 END
   WHERE user_id = p_user_id;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION app.totp_remove(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM app.totp_assert_self(p_user_id);
  DELETE FROM public.user_totp WHERE user_id = p_user_id;
END $$;

-- CREATE OR REPLACE keeps the grants made in 0018; the helper needs none beyond being callable from them.
REVOKE ALL ON FUNCTION app.totp_assert_self(uuid) FROM PUBLIC;
