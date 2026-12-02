-- 0018_two_step_sign_in.sql
-- Two-step sign-in with an authenticator app (TOTP, RFC 6238), for every account: password or work account.
--
-- Some actions are critical (changing roles, linking a sign-in to an employee, suspending people…) and need a session
-- that has passed a second factor. A work account can bring that from its identity provider; a password never can.
-- With this, anyone can add a second factor in Convoy itself: after a right code the API hands out a short-lived proof
-- that the web app sends along, and the API treats the session as multi-factor while the proof lasts.
--
-- The secret is stored encrypted by the API (AES-256-GCM, key derived from a deployment secret), in a table the
-- application role cannot read or write: every touch goes through the narrow SECURITY DEFINER functions below.

CREATE TABLE user_totp (
  user_id uuid PRIMARY KEY REFERENCES users(id),
  secret_sealed text NOT NULL,
  enabled_at timestamptz,
  -- The last 30-second step a code was accepted for: a code can never be used twice.
  last_step bigint NOT NULL DEFAULT 0,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON user_totp FROM PUBLIC;

CREATE FUNCTION app.totp_get(p_user_id uuid)
RETURNS TABLE (secret_sealed text, enabled boolean, last_step bigint, locked boolean)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT t.secret_sealed, t.enabled_at IS NOT NULL, t.last_step, COALESCE(t.locked_until > now(), false)
    FROM public.user_totp t WHERE t.user_id = p_user_id
$$;

-- Starts (or restarts) setting it up. Refuses once it is switched on: turning it off needs a right code first.
CREATE FUNCTION app.totp_begin(p_user_id uuid, p_secret_sealed text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.user_totp WHERE user_id = p_user_id AND enabled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'two-step sign-in is already on' USING ERRCODE = 'HT003';
  END IF;
  INSERT INTO public.user_totp (user_id, secret_sealed) VALUES (p_user_id, p_secret_sealed)
  ON CONFLICT (user_id) DO UPDATE SET secret_sealed = EXCLUDED.secret_sealed, last_step = 0, failed_attempts = 0, locked_until = NULL, created_at = now();
END $$;

-- Records a code check. A right code (for a step later than the last one used) also switches it on.
-- Five wrong codes in a row lock code checks for 15 minutes. Returns whether the code was accepted.
CREATE FUNCTION app.totp_record(p_user_id uuid, p_step bigint, p_ok boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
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

CREATE FUNCTION app.totp_remove(p_user_id uuid)
RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  DELETE FROM public.user_totp WHERE user_id = p_user_id
$$;

REVOKE ALL ON FUNCTION app.totp_get(uuid), app.totp_begin(uuid, text), app.totp_record(uuid, bigint, boolean), app.totp_remove(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.totp_get(uuid), app.totp_begin(uuid, text), app.totp_record(uuid, bigint, boolean), app.totp_remove(uuid) TO humantech_app;
