-- Fixes authentication against legacy users tables whose username/email are TEXT.
-- Password hashes are checked with Node bcrypt after this function returns the
-- matching account to the trusted API. Run as postgres/schema owner.

CREATE OR REPLACE FUNCTION register_app_user(
  p_name TEXT,
  p_username TEXT,
  p_email TEXT,
  p_password_hash TEXT
)
RETURNS TABLE(
  id BIGINT,
  full_name TEXT,
  username CITEXT,
  email CITEXT,
  role TEXT,
  account_status TEXT
)
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  INSERT INTO public.users(full_name, username, email, password_hash, role)
  VALUES (p_name, p_username, p_email, p_password_hash, 'user')
  RETURNING users.id,
            users.full_name,
            users.username::citext,
            users.email::citext,
            users.role,
            users.account_status
$$;

CREATE OR REPLACE FUNCTION lookup_app_user(p_identity TEXT)
RETURNS TABLE(
  id BIGINT,
  full_name TEXT,
  username CITEXT,
  email CITEXT,
  password_hash TEXT,
  role TEXT,
  account_status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM set_config('app.login_identity', p_identity, true);

  RETURN QUERY
  SELECT u.id,
         u.full_name,
         u.username::citext,
         u.email::citext,
         u.password_hash,
         u.role,
         u.account_status
  FROM public.users AS u
  WHERE lower(u.username::TEXT) = lower(p_identity)
     OR lower(u.email::TEXT) = lower(p_identity)
  LIMIT 1;
END;
$$;

DROP FUNCTION IF EXISTS authenticate_app_user(TEXT, TEXT);
REVOKE ALL ON FUNCTION register_app_user(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION lookup_app_user(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION register_app_user(TEXT, TEXT, TEXT, TEXT) TO biolock_app;
GRANT EXECUTE ON FUNCTION lookup_app_user(TEXT) TO biolock_app;
