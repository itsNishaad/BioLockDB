CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='biolock_app') THEN
    CREATE ROLE biolock_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;
ALTER ROLE biolock_app NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='biolock_catalog_owner') THEN
    CREATE ROLE biolock_catalog_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
  END IF;
END $$;
GRANT CREATE ON SCHEMA public TO biolock_catalog_owner;

CREATE TABLE IF NOT EXISTS users (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 full_name TEXT NOT NULL CHECK(length(btrim(full_name)) BETWEEN 1 AND 160),
 username CITEXT NOT NULL UNIQUE,
 email CITEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin')),
 account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','disabled')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS records (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 record_name TEXT NOT NULL,
 category TEXT NOT NULL,
 sensitivity_level TEXT NOT NULL CHECK(sensitivity_level IN ('public','normal','sensitive','highly_sensitive')),
 record_data JSONB NOT NULL DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Metadata-only catalog supports listing without granting access to protected payloads.
CREATE OR REPLACE VIEW record_catalog WITH (security_barrier=true) AS
 SELECT id,record_name,category,sensitivity_level,created_at FROM records;
GRANT SELECT(id,record_name,category,sensitivity_level,created_at) ON records TO biolock_catalog_owner;
ALTER VIEW record_catalog OWNER TO biolock_catalog_owner;
CREATE TABLE IF NOT EXISTS record_permissions (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
 role TEXT CHECK(role IN ('user','admin')),
 record_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
 permission_type TEXT NOT NULL CHECK(permission_type IN ('read','write','manage')),
 CHECK ((user_id IS NULL) <> (role IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS record_permissions_user_unique ON record_permissions(user_id,record_id,permission_type) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS record_permissions_role_unique ON record_permissions(role,record_id,permission_type) WHERE role IS NOT NULL;
CREATE TABLE IF NOT EXISTS webauthn_credentials (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 credential_id TEXT NOT NULL UNIQUE,
 public_key BYTEA NOT NULL,
 counter BIGINT NOT NULL DEFAULT 0 CHECK(counter>=0),
 transports TEXT[] NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS biometric_tokens (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 record_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 expires_at TIMESTAMPTZ NOT NULL,
 used_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS access_requests (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 record_id BIGINT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
 request_reason TEXT NOT NULL CHECK(length(btrim(request_reason)) BETWEEN 1 AND 2000),
 request_status TEXT NOT NULL DEFAULT 'pending' CHECK(request_status IN ('pending','approved','rejected')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS access_logs (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
 record_id BIGINT REFERENCES records(id) ON DELETE SET NULL,
 action TEXT NOT NULL,
 verification_status TEXT NOT NULL CHECK(verification_status IN ('not_required','verified','failed','expired')),
 access_decision TEXT NOT NULL CHECK(access_decision IN ('granted','denied')),
 rejection_reason TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS records_sensitivity_idx ON records(sensitivity_level);
CREATE INDEX IF NOT EXISTS access_logs_user_time_idx ON access_logs(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS access_logs_decision_time_idx ON access_logs(access_decision,created_at DESC);
CREATE INDEX IF NOT EXISTS access_requests_user_status_idx ON access_requests(user_id,request_status);
CREATE INDEX IF NOT EXISTS biometric_tokens_scope_idx ON biometric_tokens(user_id,record_id,expires_at);

CREATE OR REPLACE FUNCTION app_user_id() RETURNS BIGINT LANGUAGE SQL STABLE AS $$
 SELECT nullif(current_setting('app.user_id',true),'')::BIGINT
$$;
CREATE OR REPLACE FUNCTION app_role() RETURNS TEXT LANGUAGE SQL STABLE AS $$
 SELECT nullif(current_setting('app.user_role',true),'')
$$;
CREATE OR REPLACE FUNCTION register_app_user(p_name TEXT,p_username TEXT,p_email TEXT,p_password_hash TEXT)
RETURNS TABLE(id BIGINT,full_name TEXT,username CITEXT,email CITEXT,role TEXT,account_status TEXT)
LANGUAGE SQL SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 INSERT INTO public.users(full_name,username,email,password_hash,role)
 VALUES(p_name,p_username,p_email,p_password_hash,'user')
 RETURNING users.id,users.full_name,users.username::citext,users.email::citext,users.role,users.account_status
$$;
CREATE OR REPLACE FUNCTION lookup_app_user(p_identity TEXT)
RETURNS TABLE(id BIGINT,full_name TEXT,username CITEXT,email CITEXT,password_hash TEXT,role TEXT,account_status TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM set_config('app.login_identity',p_identity,true);
 RETURN QUERY SELECT u.id,u.full_name,u.username::citext,u.email::citext,u.password_hash,u.role,u.account_status FROM public.users u
 WHERE (lower(u.username::TEXT)=lower(p_identity) OR lower(u.email::TEXT)=lower(p_identity))
 LIMIT 1;
END
$$;
REVOKE ALL ON FUNCTION register_app_user(TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
DROP FUNCTION IF EXISTS authenticate_app_user(TEXT,TEXT);
REVOKE ALL ON FUNCTION lookup_app_user(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION register_app_user(TEXT,TEXT,TEXT,TEXT),lookup_app_user(TEXT) TO biolock_app;
CREATE OR REPLACE FUNCTION app_has_fresh_authorization(target_id BIGINT) RETURNS BOOLEAN
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.biometric_tokens t
  WHERE t.user_id=public.app_user_id() AND t.record_id=target_id
   AND t.token_hash=nullif(current_setting('app.authorization_hash',true),'')
   AND t.expires_at>transaction_timestamp() AND t.used_at IS NOT NULL
   AND t.used_at>=transaction_timestamp())
$$;
REVOKE ALL ON FUNCTION app_has_fresh_authorization(BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_has_fresh_authorization(BIGINT) TO biolock_app;

CREATE OR REPLACE FUNCTION protect_record_classification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.sensitivity_level IS DISTINCT FROM OLD.sensitivity_level AND app_role() <> 'admin' THEN
  RAISE EXCEPTION 'Only administrators may change sensitivity classification';
 END IF;
 NEW.updated_at := now(); RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS records_classification_guard ON records;
CREATE TRIGGER records_classification_guard BEFORE UPDATE ON records FOR EACH ROW EXECUTE FUNCTION protect_record_classification();

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE records ENABLE ROW LEVEL SECURITY;
ALTER TABLE records FORCE ROW LEVEL SECURITY;
ALTER TABLE record_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_permissions FORCE ROW LEVEL SECURITY;
ALTER TABLE webauthn_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE webauthn_credentials FORCE ROW LEVEL SECURITY;
ALTER TABLE biometric_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE biometric_tokens FORCE ROW LEVEL SECURITY;
ALTER TABLE access_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE access_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_logs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_self_or_admin ON users;
CREATE POLICY users_self_or_admin ON users FOR SELECT USING(id=app_user_id() OR app_role()='admin');
DROP POLICY IF EXISTS users_auth_lookup ON users;
CREATE POLICY users_auth_lookup ON users FOR SELECT USING (
 lower(username::TEXT)=lower(nullif(current_setting('app.login_identity',true),'')) OR
 lower(email::TEXT)=lower(nullif(current_setting('app.login_identity',true),''))
);
DROP POLICY IF EXISTS users_public_registration ON users;
CREATE POLICY users_public_registration ON users FOR INSERT WITH CHECK(role='user');
DROP POLICY IF EXISTS users_admin_update ON users;
CREATE POLICY users_admin_update ON users FOR UPDATE USING(app_role()='admin') WITH CHECK(app_role()='admin');
DROP POLICY IF EXISTS users_self_profile_update ON users;
CREATE POLICY users_self_profile_update ON users FOR UPDATE
 USING(id=app_user_id()) WITH CHECK(id=app_user_id());
DROP POLICY IF EXISTS records_listing ON records;
CREATE POLICY records_listing ON records FOR SELECT USING (sensitivity_level IN ('public','normal') OR app_role()='admin' OR app_has_fresh_authorization(id));
DROP POLICY IF EXISTS records_admin_insert ON records;
CREATE POLICY records_admin_insert ON records FOR INSERT WITH CHECK(app_role()='admin');
DROP POLICY IF EXISTS records_admin_update ON records;
CREATE POLICY records_admin_update ON records FOR UPDATE USING(app_role()='admin') WITH CHECK(app_role()='admin');
DROP POLICY IF EXISTS records_admin_delete ON records;
CREATE POLICY records_admin_delete ON records FOR DELETE USING(app_role()='admin');
DROP POLICY IF EXISTS permissions_admin ON record_permissions;
CREATE POLICY permissions_admin ON record_permissions FOR ALL USING(app_role()='admin') WITH CHECK(app_role()='admin');
DROP POLICY IF EXISTS credentials_owner ON webauthn_credentials;
CREATE POLICY credentials_owner ON webauthn_credentials FOR ALL USING(user_id=app_user_id() OR app_role()='admin') WITH CHECK(user_id=app_user_id() OR app_role()='admin');
DROP POLICY IF EXISTS tokens_owner ON biometric_tokens;
CREATE POLICY tokens_owner ON biometric_tokens FOR ALL USING(user_id=app_user_id()) WITH CHECK(user_id=app_user_id());
DROP POLICY IF EXISTS requests_owner ON access_requests;
CREATE POLICY requests_owner ON access_requests FOR SELECT USING(user_id=app_user_id() OR app_role()='admin');
DROP POLICY IF EXISTS requests_insert_owner ON access_requests;
CREATE POLICY requests_insert_owner ON access_requests FOR INSERT WITH CHECK(user_id=app_user_id());
DROP POLICY IF EXISTS requests_admin_update ON access_requests;
CREATE POLICY requests_admin_update ON access_requests FOR UPDATE USING(app_role()='admin') WITH CHECK(app_role()='admin');
DROP POLICY IF EXISTS logs_owner_or_admin ON access_logs;
CREATE POLICY logs_owner_or_admin ON access_logs FOR SELECT USING(user_id=app_user_id() OR app_role()='admin');
DROP POLICY IF EXISTS logs_insert_self ON access_logs;
CREATE POLICY logs_insert_self ON access_logs FOR INSERT WITH CHECK(user_id=app_user_id());
DROP POLICY IF EXISTS logs_auth_failure_insert ON access_logs;
CREATE POLICY logs_auth_failure_insert ON access_logs FOR INSERT
 WITH CHECK(user_id IS NULL AND action='login_failed' AND verification_status='failed' AND access_decision='denied');

GRANT USAGE ON SCHEMA public TO biolock_app;
REVOKE ALL ON users FROM biolock_app;
GRANT SELECT(id,full_name,username,email,role,account_status,created_at) ON users TO biolock_app;
GRANT UPDATE(full_name,email,role,account_status) ON users TO biolock_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON records TO biolock_app;
GRANT SELECT ON record_catalog TO biolock_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON record_permissions TO biolock_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON webauthn_credentials TO biolock_app;
GRANT SELECT,INSERT,UPDATE ON biometric_tokens TO biolock_app;
GRANT SELECT,INSERT,UPDATE ON access_requests TO biolock_app;
GRANT SELECT,INSERT ON access_logs TO biolock_app;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO biolock_app;
GRANT EXECUTE ON FUNCTION app_user_id(),app_role() TO biolock_app;

-- SECURITY DEFINER note: app_has_fresh_authorization is owned by the migration owner,
-- uses a fixed search_path, returns only a boolean, and grants no write privileges.
-- The application login must never be the schema owner or a superuser/BYPASSRLS role.
-- record_catalog is owned by a NOLOGIN BYPASSRLS role and exposes metadata columns only;
-- biolock_app itself is explicitly forced to NOSUPERUSER/NOBYPASSRLS above.
