-- 007: Security hardening, tiered sensitivity, request lifecycle and tamper-resistant audit.
-- Run as the schema owner (DATABASE_ADMIN_URL). Additive: no rows are deleted.
--
-- Access model enforced by PostgreSQL after this migration:
--   public            any signed-in user may read.
--   normal            the user assigned to the record's customer may read; admins may read.
--   sensitive         assigned user + approved, unexpired request + fresh single-use WebAuthn token.
--                     Admins need their own fresh WebAuthn token.
--   highly_sensitive  as sensitive, but the approval is single-use and expires within 24 hours.
--
-- Custom SQLSTATEs raised by this schema (mapped to HTTP status codes by the API):
--   BL400 invalid input, BL403 not permitted, BL404 not found, BL409 invalid state transition.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. Helpers
-- ---------------------------------------------------------------------------

-- Sessions that bypass RLS (superuser/BYPASSRLS owner sessions used for setup and imports)
-- also bypass the application-level guard triggers below. biolock_app is never such a role.
CREATE OR REPLACE FUNCTION app_is_maintenance_session() RETURNS BOOLEAN
LANGUAGE SQL STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user), false)
$$;

-- ---------------------------------------------------------------------------
-- 1. Users: case-insensitive identity, role/status guard
-- ---------------------------------------------------------------------------

CREATE UNIQUE INDEX IF NOT EXISTS users_username_ci_key ON users (lower(username::TEXT));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_ci_key ON users (lower(email::TEXT));
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
GRANT SELECT (last_login_at, updated_at) ON users TO biolock_app;
GRANT UPDATE (last_login_at) ON users TO biolock_app;

CREATE OR REPLACE FUNCTION guard_user_changes() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.app_is_maintenance_session() THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.username IS DISTINCT FROM OLD.username
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Account identifiers cannot be changed.' USING ERRCODE = 'BL403';
    END IF;
    IF NEW.role IS DISTINCT FROM OLD.role OR NEW.account_status IS DISTINCT FROM OLD.account_status THEN
      IF public.app_role() IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'Only administrators can change roles or account status.' USING ERRCODE = 'BL403';
      END IF;
      IF OLD.id = public.app_user_id() THEN
        RAISE EXCEPTION 'Administrators cannot change their own role or account status.' USING ERRCODE = 'BL403';
      END IF;
    END IF;
  END IF;
  IF OLD.role = 'admin' AND OLD.account_status = 'active'
     AND (NEW.role <> 'admin' OR NEW.account_status <> 'active')
     AND NOT EXISTS (SELECT 1 FROM public.users u
                     WHERE u.role = 'admin' AND u.account_status = 'active' AND u.id <> OLD.id) THEN
    RAISE EXCEPTION 'At least one active administrator must remain.' USING ERRCODE = 'BL409';
  END IF;
  IF ROW(NEW.full_name, NEW.email, NEW.role, NEW.account_status)
     IS DISTINCT FROM ROW(OLD.full_name, OLD.email, OLD.role, OLD.account_status) THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS users_guard ON users;
CREATE TRIGGER users_guard BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION guard_user_changes();

-- The login lookup runs inside lookup_app_user (SECURITY DEFINER). Bind its policy to the
-- owner role so the application role cannot widen its own visibility via app.login_identity.
DROP POLICY IF EXISTS users_auth_lookup ON users;
CREATE POLICY users_auth_lookup ON users FOR SELECT TO CURRENT_USER USING (
  lower(username::TEXT) = lower(nullif(current_setting('app.login_identity', true), '')) OR
  lower(email::TEXT) = lower(nullif(current_setting('app.login_identity', true), ''))
);

-- ---------------------------------------------------------------------------
-- 2. Records: constraints, indexes, scoped metadata catalog
-- ---------------------------------------------------------------------------

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'records_name_length_check') THEN
    ALTER TABLE records ADD CONSTRAINT records_name_length_check
      CHECK (length(btrim(record_name)) BETWEEN 1 AND 200) NOT VALID;
    ALTER TABLE records VALIDATE CONSTRAINT records_name_length_check;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'records_category_length_check') THEN
    ALTER TABLE records ADD CONSTRAINT records_category_length_check
      CHECK (length(btrim(category)) BETWEEN 1 AND 80) NOT VALID;
    ALTER TABLE records VALIDATE CONSTRAINT records_category_length_check;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS records_created_id_idx ON records (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS records_customer_created_idx ON records (customer_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS records_category_created_idx ON records (category, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS records_name_prefix_idx ON records (record_name text_pattern_ops);
CREATE INDEX IF NOT EXISTS records_customer_prefix_idx ON records (customer_id text_pattern_ops);

-- Metadata-only catalog, now filtered at the database layer: admins see all metadata,
-- users see public rows and rows of customers assigned to them. Never exposes record_data.
--
-- security_barrier is intentionally off. It only defends against callers who can write
-- arbitrary predicates as biolock_app; such a caller can also set app.user_role itself, so
-- the barrier adds no protection in this trust model, while it prevents the planner from
-- using indexes for ORDER BY/LIMIT over 550k rows. The row filter below is the control.
GRANT SELECT (updated_at) ON records TO biolock_catalog_owner;
GRANT SELECT (customer_id, user_id) ON customer_accounts TO biolock_catalog_owner;
CREATE OR REPLACE VIEW record_catalog WITH (security_barrier = false) AS
  SELECT r.id, r.record_name, r.category, r.sensitivity_level, r.created_at, r.customer_id, r.updated_at
  FROM records r
  WHERE public.app_role() = 'admin'
     OR (r.sensitivity_level = 'public' AND public.app_user_id() IS NOT NULL)
     OR EXISTS (SELECT 1 FROM customer_accounts ca
                WHERE ca.customer_id = r.customer_id AND ca.user_id = public.app_user_id());
ALTER VIEW record_catalog OWNER TO biolock_catalog_owner;
GRANT SELECT ON record_catalog TO biolock_app;

CREATE OR REPLACE FUNCTION protect_record_classification() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.sensitivity_level IS DISTINCT FROM OLD.sensitivity_level
     AND public.app_role() IS DISTINCT FROM 'admin'
     AND NOT public.app_is_maintenance_session() THEN
    RAISE EXCEPTION 'Only administrators may change sensitivity classification.' USING ERRCODE = 'BL403';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Admin metadata changes (name, category, customer, classification) without reading the
-- payload. PostgreSQL checks the new row of an UPDATE against the read policy, so raising a
-- record to a protected tier cannot be done by a plain UPDATE. Raising classification is
-- always allowed; lowering a protected record's classification (which would weaken its
-- controls) requires the administrator's own fresh device verification in this transaction.
CREATE OR REPLACE FUNCTION admin_update_record_metadata(
  p_record_id BIGINT, p_record_name TEXT, p_category TEXT, p_customer_id TEXT, p_level TEXT
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_old TEXT;
  v_rank CONSTANT JSONB := '{"public":0,"normal":1,"sensitive":2,"highly_sensitive":3}';
BEGIN
  IF public.app_role() IS DISTINCT FROM 'admin' OR public.app_user_id() IS NULL THEN
    RAISE EXCEPTION 'Administrator access is required.' USING ERRCODE = 'BL403';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.app_user_id()
                 AND u.role = 'admin' AND u.account_status = 'active') THEN
    RAISE EXCEPTION 'Administrator access is required.' USING ERRCODE = 'BL403';
  END IF;
  IF p_level IS NULL OR NOT v_rank ? p_level THEN
    RAISE EXCEPTION 'Invalid classification.' USING ERRCODE = 'BL400';
  END IF;
  SELECT r.sensitivity_level INTO v_old FROM public.records r WHERE r.id = p_record_id FOR UPDATE;
  IF v_old IS NULL THEN
    RAISE EXCEPTION 'Record not found.' USING ERRCODE = 'BL404';
  END IF;
  IF (v_rank ->> v_old)::INT >= 2 AND (v_rank ->> p_level)::INT < (v_rank ->> v_old)::INT
     AND NOT public.app_has_fresh_authorization(p_record_id) THEN
    RAISE EXCEPTION 'Lowering the classification of a protected record requires fresh device verification.'
      USING ERRCODE = 'BL403';
  END IF;
  UPDATE public.records
     SET record_name = btrim(p_record_name), category = btrim(p_category),
         customer_id = nullif(btrim(coalesce(p_customer_id, '')), ''), sensitivity_level = p_level
   WHERE id = p_record_id;
END $$;
REVOKE ALL ON FUNCTION admin_update_record_metadata(BIGINT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_update_record_metadata(BIGINT, TEXT, TEXT, TEXT, TEXT) TO biolock_app;

-- ---------------------------------------------------------------------------
-- 3. Access requests: lifecycle, expiry, decision metadata
-- ---------------------------------------------------------------------------

ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS decided_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS decision_note TEXT;
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ;

-- A user's approval for a protected record is valid when it is approved, not expired,
-- not consumed (except within the transaction that consumed it), and, for highly
-- sensitive records, was explicitly decided with an expiry.
CREATE OR REPLACE FUNCTION app_has_valid_approval(target_id BIGINT, target_level TEXT) RETURNS BOOLEAN
LANGUAGE SQL STABLE SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.access_requests ar
    WHERE ar.record_id = target_id
      AND ar.user_id = public.app_user_id()
      AND ar.request_status = 'approved'
      AND (ar.expires_at IS NULL OR ar.expires_at > transaction_timestamp())
      AND (ar.consumed_at IS NULL OR ar.consumed_at = transaction_timestamp())
      AND (target_level <> 'highly_sensitive' OR (ar.expires_at IS NOT NULL AND ar.decided_at IS NOT NULL))
  )
$$;

DO $$ DECLARE c RECORD; BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.access_requests'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%request_status%' LOOP
    EXECUTE format('ALTER TABLE public.access_requests DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'access_requests_decision_note_check') THEN
    ALTER TABLE access_requests ADD CONSTRAINT access_requests_decision_note_check
      CHECK (decision_note IS NULL OR length(decision_note) <= 1000);
  END IF;
END $$;
ALTER TABLE access_requests ADD CONSTRAINT access_requests_request_status_check
  CHECK (request_status IN ('pending', 'approved', 'rejected', 'revoked', 'cancelled'));

-- Backfill decision metadata for decisions made before this migration, from the audit log.
UPDATE access_requests ar SET decided_by = l.user_id, decided_at = l.created_at
FROM (
  SELECT DISTINCT ON (record_id, action) record_id, action, user_id, created_at
  FROM access_logs WHERE action IN ('access_request_approved', 'access_request_rejected')
  ORDER BY record_id, action, created_at DESC
) l
WHERE ar.decided_at IS NULL AND ar.request_status IN ('approved', 'rejected')
  AND l.record_id = ar.record_id AND l.action = 'access_request_' || ar.request_status;

CREATE UNIQUE INDEX IF NOT EXISTS access_requests_one_pending_idx
  ON access_requests (user_id, record_id) WHERE request_status = 'pending';
CREATE INDEX IF NOT EXISTS access_requests_record_user_idx
  ON access_requests (record_id, user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS access_requests_status_created_idx
  ON access_requests (request_status, created_at DESC);

CREATE OR REPLACE FUNCTION guard_access_request_changes() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v_level TEXT;
BEGIN
  IF public.app_is_maintenance_session() THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.request_status := 'pending';
    NEW.decided_by := NULL; NEW.decided_at := NULL; NEW.decision_note := NULL;
    NEW.expires_at := NULL; NEW.consumed_at := NULL; NEW.created_at := now();
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.record_id IS DISTINCT FROM OLD.record_id OR NEW.request_reason IS DISTINCT FROM OLD.request_reason
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.consumed_at IS DISTINCT FROM OLD.consumed_at THEN
    RAISE EXCEPTION 'Access request history cannot be rewritten.' USING ERRCODE = 'BL403';
  END IF;

  IF NEW.request_status = OLD.request_status THEN
    IF ROW(NEW.decided_by, NEW.decided_at, NEW.decision_note, NEW.expires_at)
       IS DISTINCT FROM ROW(OLD.decided_by, OLD.decided_at, OLD.decision_note, OLD.expires_at) THEN
      RAISE EXCEPTION 'A decided access request cannot be edited.' USING ERRCODE = 'BL409';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.request_status = 'pending' AND NEW.request_status = 'cancelled' THEN
    IF OLD.user_id IS DISTINCT FROM public.app_user_id() THEN
      RAISE EXCEPTION 'Only the requester can cancel this request.' USING ERRCODE = 'BL403';
    END IF;
    NEW.decided_by := public.app_user_id(); NEW.decided_at := now();
    NEW.expires_at := NULL; NEW.decision_note := NULL;
    RETURN NEW;
  END IF;

  IF public.app_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only administrators can decide access requests.' USING ERRCODE = 'BL403';
  END IF;
  IF OLD.user_id = public.app_user_id() THEN
    RAISE EXCEPTION 'Administrators cannot decide their own access requests.' USING ERRCODE = 'BL403';
  END IF;

  IF OLD.request_status = 'pending' AND NEW.request_status IN ('approved', 'rejected') THEN
    NEW.decided_by := public.app_user_id(); NEW.decided_at := now();
    IF NEW.request_status = 'approved' THEN
      SELECT rc.sensitivity_level INTO v_level FROM public.record_catalog rc WHERE rc.id = NEW.record_id;
      IF NEW.expires_at IS NOT NULL AND NEW.expires_at <= now() THEN
        RAISE EXCEPTION 'Approval expiry must be in the future.' USING ERRCODE = 'BL400';
      END IF;
      IF v_level = 'highly_sensitive' THEN
        NEW.expires_at := least(coalesce(NEW.expires_at, now() + interval '24 hours'), now() + interval '24 hours');
      END IF;
    ELSE
      NEW.expires_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.request_status = 'approved' AND NEW.request_status = 'revoked' THEN
    NEW.decided_by := public.app_user_id(); NEW.decided_at := now();
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'An access request cannot move from % to %.', OLD.request_status, NEW.request_status
    USING ERRCODE = 'BL409';
END $$;
DROP TRIGGER IF EXISTS access_requests_guard ON access_requests;
CREATE TRIGGER access_requests_guard BEFORE INSERT OR UPDATE ON access_requests
  FOR EACH ROW EXECUTE FUNCTION guard_access_request_changes();

-- Requests may only be created as pending, by the requester, for a protected record of a
-- customer assigned to them.
DROP POLICY IF EXISTS requests_insert_owner ON access_requests;
CREATE POLICY requests_insert_owner ON access_requests FOR INSERT WITH CHECK (
  user_id = app_user_id() AND request_status = 'pending' AND EXISTS (
    SELECT 1 FROM record_catalog rc
    WHERE rc.id = access_requests.record_id
      AND rc.sensitivity_level IN ('sensitive', 'highly_sensitive')
      AND EXISTS (SELECT 1 FROM customer_accounts ca
                  WHERE ca.customer_id = rc.customer_id AND ca.user_id = app_user_id()))
);
DROP POLICY IF EXISTS requests_owner_cancel ON access_requests;
CREATE POLICY requests_owner_cancel ON access_requests FOR UPDATE
  USING (user_id = app_user_id() AND request_status = 'pending')
  WITH CHECK (user_id = app_user_id() AND request_status = 'cancelled');
GRANT SELECT, INSERT, UPDATE ON access_requests TO biolock_app;

-- ---------------------------------------------------------------------------
-- 4. WebAuthn credentials: metadata, least-privilege updates
-- ---------------------------------------------------------------------------

ALTER TABLE webauthn_credentials ADD COLUMN IF NOT EXISTS nickname TEXT;
ALTER TABLE webauthn_credentials ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;
ALTER TABLE webauthn_credentials ADD COLUMN IF NOT EXISTS device_type TEXT;
ALTER TABLE webauthn_credentials ADD COLUMN IF NOT EXISTS backed_up BOOLEAN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'webauthn_credentials_nickname_check') THEN
    ALTER TABLE webauthn_credentials ADD CONSTRAINT webauthn_credentials_nickname_check
      CHECK (nickname IS NULL OR length(btrim(nickname)) BETWEEN 1 AND 60);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS webauthn_credentials_user_idx ON webauthn_credentials (user_id);

REVOKE UPDATE ON webauthn_credentials FROM biolock_app;
GRANT UPDATE (counter, last_used_at, nickname) ON webauthn_credentials TO biolock_app;
DROP POLICY IF EXISTS credentials_owner ON webauthn_credentials;
DROP POLICY IF EXISTS credentials_select ON webauthn_credentials;
DROP POLICY IF EXISTS credentials_insert_self ON webauthn_credentials;
DROP POLICY IF EXISTS credentials_update_self ON webauthn_credentials;
DROP POLICY IF EXISTS credentials_delete ON webauthn_credentials;
CREATE POLICY credentials_select ON webauthn_credentials FOR SELECT
  USING (user_id = app_user_id() OR app_role() = 'admin');
CREATE POLICY credentials_insert_self ON webauthn_credentials FOR INSERT
  WITH CHECK (user_id = app_user_id());
CREATE POLICY credentials_update_self ON webauthn_credentials FOR UPDATE
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
-- Admins may remove (reset) another user's authenticators, e.g. after device loss.
CREATE POLICY credentials_delete ON webauthn_credentials FOR DELETE
  USING (user_id = app_user_id() OR app_role() = 'admin');

-- ---------------------------------------------------------------------------
-- 5. Biometric authorization tokens: bound to an authenticator, issued/consumed only
--    through validated functions
-- ---------------------------------------------------------------------------

ALTER TABLE biometric_tokens ADD COLUMN IF NOT EXISTS credential_id BIGINT
  REFERENCES webauthn_credentials(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS biometric_tokens_credential_idx ON biometric_tokens (credential_id);

REVOKE ALL ON biometric_tokens FROM biolock_app;
GRANT SELECT (id, user_id, record_id, credential_id, expires_at, used_at, created_at)
  ON biometric_tokens TO biolock_app;
DROP POLICY IF EXISTS tokens_owner ON biometric_tokens;
DROP POLICY IF EXISTS tokens_select ON biometric_tokens;
CREATE POLICY tokens_select ON biometric_tokens FOR SELECT
  USING (user_id = app_user_id() OR app_role() = 'admin');

CREATE OR REPLACE FUNCTION guard_token_changes() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF ROW(NEW.id, NEW.user_id, NEW.record_id, NEW.credential_id, NEW.token_hash, NEW.expires_at, NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id, OLD.user_id, OLD.record_id, OLD.credential_id, OLD.token_hash, OLD.expires_at, OLD.created_at)
     OR OLD.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'Authorization tokens are immutable and single-use.' USING ERRCODE = 'BL403';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS biometric_tokens_guard ON biometric_tokens;
CREATE TRIGGER biometric_tokens_guard BEFORE UPDATE ON biometric_tokens
  FOR EACH ROW EXECUTE FUNCTION guard_token_changes();

-- A token authorizes exactly one read/write of one record, in the transaction that consumed it.
CREATE OR REPLACE FUNCTION app_has_fresh_authorization(target_id BIGINT) RETURNS BOOLEAN
LANGUAGE SQL STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.biometric_tokens t
    WHERE t.user_id = public.app_user_id() AND t.record_id = target_id
      AND t.credential_id IS NOT NULL
      AND t.token_hash = nullif(current_setting('app.authorization_hash', true), '')
      AND t.expires_at > transaction_timestamp()
      AND t.used_at = transaction_timestamp())
$$;

-- Called by the API only after it has verified a WebAuthn assertion. Re-checks every
-- database-side precondition so an API bug cannot mint a token the policy would not allow.
CREATE OR REPLACE FUNCTION issue_record_authorization(
  p_record_id BIGINT, p_credential_id BIGINT, p_token_hash TEXT, p_ttl_seconds INTEGER DEFAULT 60
) RETURNS TIMESTAMPTZ
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_user BIGINT := public.app_user_id();
  v_role TEXT := public.app_role();
  v_level TEXT; v_customer TEXT; v_expires TIMESTAMPTZ;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'No authenticated user context.' USING ERRCODE = 'BL403';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid authorization token.' USING ERRCODE = 'BL400';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u
                 WHERE u.id = v_user AND u.account_status = 'active' AND u.role = v_role) THEN
    RAISE EXCEPTION 'Account is not active.' USING ERRCODE = 'BL403';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.webauthn_credentials c WHERE c.id = p_credential_id AND c.user_id = v_user) THEN
    RAISE EXCEPTION 'Authenticator is not registered to this account.' USING ERRCODE = 'BL403';
  END IF;
  SELECT r.sensitivity_level, r.customer_id INTO v_level, v_customer FROM public.records r WHERE r.id = p_record_id;
  IF v_level IS NULL THEN
    RAISE EXCEPTION 'Record not found.' USING ERRCODE = 'BL404';
  END IF;
  IF v_level NOT IN ('sensitive', 'highly_sensitive') THEN
    RAISE EXCEPTION 'This record does not require device verification.' USING ERRCODE = 'BL409';
  END IF;
  IF v_role IS DISTINCT FROM 'admin' THEN
    IF NOT EXISTS (SELECT 1 FROM public.customer_accounts ca WHERE ca.customer_id = v_customer AND ca.user_id = v_user) THEN
      RAISE EXCEPTION 'Record not found.' USING ERRCODE = 'BL404';
    END IF;
    IF NOT public.app_has_valid_approval(p_record_id, v_level) THEN
      RAISE EXCEPTION 'An approved, unexpired access request is required.' USING ERRCODE = 'BL403';
    END IF;
  END IF;
  v_expires := transaction_timestamp() + make_interval(secs => least(greatest(coalesce(p_ttl_seconds, 60), 15), 120));
  INSERT INTO public.biometric_tokens (user_id, record_id, credential_id, token_hash, expires_at)
  VALUES (v_user, p_record_id, p_credential_id, p_token_hash, v_expires);
  RETURN v_expires;
END $$;

-- Consumes a token for the current transaction. For highly sensitive records the user's
-- approval is consumed at the same time, so it cannot be used for a second read.
CREATE OR REPLACE FUNCTION consume_record_authorization(p_record_id BIGINT, p_token_hash TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_user BIGINT := public.app_user_id(); v_token BIGINT; v_level TEXT;
BEGIN
  IF v_user IS NULL OR coalesce(p_token_hash, '') = '' THEN RETURN false; END IF;
  UPDATE public.biometric_tokens SET used_at = transaction_timestamp()
  WHERE user_id = v_user AND record_id = p_record_id AND token_hash = p_token_hash
    AND used_at IS NULL AND credential_id IS NOT NULL AND expires_at > transaction_timestamp()
  RETURNING id INTO v_token;
  IF v_token IS NULL THEN RETURN false; END IF;
  IF public.app_role() IS DISTINCT FROM 'admin' THEN
    SELECT r.sensitivity_level INTO v_level FROM public.records r WHERE r.id = p_record_id;
    IF v_level = 'highly_sensitive' THEN
      UPDATE public.access_requests SET consumed_at = transaction_timestamp()
      WHERE id = (SELECT ar.id FROM public.access_requests ar
                  WHERE ar.record_id = p_record_id AND ar.user_id = v_user AND ar.request_status = 'approved'
                    AND ar.consumed_at IS NULL AND ar.expires_at > transaction_timestamp()
                  ORDER BY ar.decided_at DESC NULLS LAST, ar.id DESC LIMIT 1);
    END IF;
  END IF;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION issue_record_authorization(BIGINT, BIGINT, TEXT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION consume_record_authorization(BIGINT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_has_fresh_authorization(BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION issue_record_authorization(BIGINT, BIGINT, TEXT, INTEGER),
  consume_record_authorization(BIGINT, TEXT), app_has_fresh_authorization(BIGINT),
  app_has_valid_approval(BIGINT, TEXT), app_is_maintenance_session() TO biolock_app;

-- ---------------------------------------------------------------------------
-- 6. Tiered record read policy
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS records_listing ON records;
CREATE POLICY records_listing ON records FOR SELECT USING (
  (sensitivity_level = 'public' AND app_user_id() IS NOT NULL)
  OR (app_role() = 'admin'
      AND (sensitivity_level = 'normal' OR app_has_fresh_authorization(id)))
  OR (app_role() IS DISTINCT FROM 'admin'
      AND customer_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM customer_accounts ca
                  WHERE ca.customer_id = records.customer_id AND ca.user_id = app_user_id())
      AND (sensitivity_level = 'normal'
           OR (sensitivity_level IN ('sensitive', 'highly_sensitive')
               AND app_has_valid_approval(id, sensitivity_level)
               AND app_has_fresh_authorization(id))))
);

-- ---------------------------------------------------------------------------
-- 7. Audit log: append-only, keeps identifiers of deleted users/records, DB-level triggers
-- ---------------------------------------------------------------------------

ALTER TABLE access_logs ADD COLUMN IF NOT EXISTS target_user_id BIGINT;
ALTER TABLE access_logs ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb;
DO $$ DECLARE c RECORD; BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.access_logs'::regclass AND contype = 'f' LOOP
    EXECUTE format('ALTER TABLE public.access_logs DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS access_logs_created_idx ON access_logs (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS access_logs_action_created_idx ON access_logs (action, created_at DESC);
CREATE INDEX IF NOT EXISTS access_logs_record_created_idx ON access_logs (record_id, created_at DESC);
CREATE INDEX IF NOT EXISTS access_logs_target_created_idx ON access_logs (target_user_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_tampering() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit log entries are append-only.' USING ERRCODE = 'BL403';
END $$;
DROP TRIGGER IF EXISTS access_logs_append_only ON access_logs;
CREATE TRIGGER access_logs_append_only BEFORE UPDATE OR DELETE ON access_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_tampering();
DROP TRIGGER IF EXISTS access_logs_no_truncate ON access_logs;
CREATE TRIGGER access_logs_no_truncate BEFORE TRUNCATE ON access_logs
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_tampering();

DROP POLICY IF EXISTS logs_owner_or_admin ON access_logs;
CREATE POLICY logs_owner_or_admin ON access_logs FOR SELECT USING (
  user_id = app_user_id() OR target_user_id = app_user_id() OR app_role() = 'admin'
);
DROP POLICY IF EXISTS logs_insert_self ON access_logs;
CREATE POLICY logs_insert_self ON access_logs FOR INSERT WITH CHECK (
  user_id = app_user_id() AND (target_user_id IS NULL OR target_user_id = app_user_id() OR app_role() = 'admin')
);

-- Audit trigger helpers. SECURITY DEFINER so entries are written regardless of the actor's
-- insert policy; the actor is always taken from the trusted transaction context.
CREATE OR REPLACE FUNCTION audit_event(
  p_action TEXT, p_record_id BIGINT, p_target_user BIGINT, p_decision TEXT, p_details JSONB
) RETURNS VOID
LANGUAGE SQL SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.access_logs (user_id, record_id, target_user_id, action, verification_status, access_decision, details)
  VALUES (public.app_user_id(), p_record_id, p_target_user, p_action, 'not_required', p_decision, coalesce(p_details, '{}'::jsonb))
$$;
REVOKE ALL ON FUNCTION audit_event(TEXT, BIGINT, BIGINT, TEXT, JSONB) FROM PUBLIC;

CREATE OR REPLACE FUNCTION audit_user_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_fields TEXT[] := '{}';
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.audit_event('account_created', NULL, NEW.id, 'granted', jsonb_build_object('role', NEW.role));
    RETURN NULL;
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    PERFORM public.audit_event('user_role_changed', NULL, NEW.id, 'granted',
      jsonb_build_object('from', OLD.role, 'to', NEW.role));
  END IF;
  IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    PERFORM public.audit_event('user_status_changed', NULL, NEW.id, 'granted',
      jsonb_build_object('from', OLD.account_status, 'to', NEW.account_status));
  END IF;
  IF NEW.full_name IS DISTINCT FROM OLD.full_name THEN v_fields := array_append(v_fields, 'full_name'); END IF;
  IF NEW.email IS DISTINCT FROM OLD.email THEN v_fields := array_append(v_fields, 'email'); END IF;
  IF cardinality(v_fields) > 0 THEN
    PERFORM public.audit_event('user_profile_updated', NULL, NEW.id, 'granted', jsonb_build_object('fields', v_fields));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS users_audit ON users;
CREATE TRIGGER users_audit AFTER INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION audit_user_changes();

-- Record changes made through the application are audited (field names only, never values
-- of record_data). Bulk owner/maintenance imports carry no user context and are skipped.
CREATE OR REPLACE FUNCTION audit_record_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_fields TEXT[] := '{}';
BEGIN
  IF public.app_user_id() IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM public.audit_event('record_created', NEW.id, NULL, 'granted',
      jsonb_build_object('classification', NEW.sensitivity_level, 'category', NEW.category));
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.audit_event('record_deleted', OLD.id, NULL, 'granted',
      jsonb_build_object('record_name', OLD.record_name, 'classification', OLD.sensitivity_level));
  ELSE
    IF NEW.sensitivity_level IS DISTINCT FROM OLD.sensitivity_level THEN
      PERFORM public.audit_event('record_classification_changed', NEW.id, NULL, 'granted',
        jsonb_build_object('from', OLD.sensitivity_level, 'to', NEW.sensitivity_level));
    END IF;
    IF NEW.record_name IS DISTINCT FROM OLD.record_name THEN v_fields := array_append(v_fields, 'record_name'); END IF;
    IF NEW.category IS DISTINCT FROM OLD.category THEN v_fields := array_append(v_fields, 'category'); END IF;
    IF NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN v_fields := array_append(v_fields, 'customer_id'); END IF;
    IF NEW.record_data IS DISTINCT FROM OLD.record_data THEN v_fields := array_append(v_fields, 'record_data'); END IF;
    IF cardinality(v_fields) > 0 THEN
      PERFORM public.audit_event('record_updated', NEW.id, NULL, 'granted', jsonb_build_object('fields', v_fields));
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS records_audit ON records;
CREATE TRIGGER records_audit AFTER INSERT OR UPDATE OR DELETE ON records
  FOR EACH ROW EXECUTE FUNCTION audit_record_changes();

CREATE OR REPLACE FUNCTION audit_request_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.audit_event('access_request_submitted', NEW.record_id, NEW.user_id, 'granted',
      jsonb_build_object('request_id', NEW.id));
  ELSIF NEW.request_status IS DISTINCT FROM OLD.request_status THEN
    PERFORM public.audit_event('access_request_' || NEW.request_status, NEW.record_id, NEW.user_id,
      CASE WHEN NEW.request_status = 'approved' THEN 'granted' ELSE 'denied' END,
      jsonb_strip_nulls(jsonb_build_object('request_id', NEW.id, 'expires_at', NEW.expires_at,
        'note', NEW.decision_note)));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS access_requests_audit ON access_requests;
CREATE TRIGGER access_requests_audit AFTER INSERT OR UPDATE ON access_requests
  FOR EACH ROW EXECUTE FUNCTION audit_request_changes();

CREATE OR REPLACE FUNCTION audit_customer_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.audit_event('customer_assigned', NULL, NEW.user_id, 'granted',
      jsonb_build_object('customer_id', NEW.customer_id));
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.audit_event('customer_unassigned', NULL, OLD.user_id, 'granted',
      jsonb_build_object('customer_id', OLD.customer_id));
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    PERFORM public.audit_event('customer_reassigned', NULL, NEW.user_id, 'granted',
      jsonb_build_object('customer_id', NEW.customer_id, 'previous_user_id', OLD.user_id));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS customer_accounts_audit ON customer_accounts;
CREATE TRIGGER customer_accounts_audit AFTER INSERT OR UPDATE OR DELETE ON customer_accounts
  FOR EACH ROW EXECUTE FUNCTION audit_customer_assignment();

CREATE OR REPLACE FUNCTION audit_credential_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.audit_event('authenticator_registered', NULL, NEW.user_id, 'granted',
      jsonb_strip_nulls(jsonb_build_object('credential', NEW.id, 'device_type', NEW.device_type)));
  ELSE
    PERFORM public.audit_event('authenticator_removed', NULL, OLD.user_id, 'granted',
      jsonb_build_object('credential', OLD.id,
        'by_administrator', public.app_user_id() IS DISTINCT FROM OLD.user_id));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS webauthn_credentials_audit ON webauthn_credentials;
CREATE TRIGGER webauthn_credentials_audit AFTER INSERT OR DELETE ON webauthn_credentials
  FOR EACH ROW EXECUTE FUNCTION audit_credential_changes();

COMMIT;
