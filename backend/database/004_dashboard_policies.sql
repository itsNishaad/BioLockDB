-- Add the user profile self-update policy and allow auditable login failures.
-- Run in BioLockDB as postgres/schema owner.
DROP POLICY IF EXISTS users_self_profile_update ON users;
CREATE POLICY users_self_profile_update ON users FOR UPDATE
  USING (id = app_user_id()) WITH CHECK (id = app_user_id());
GRANT UPDATE(full_name, email) ON users TO biolock_app;

DROP POLICY IF EXISTS logs_auth_failure_insert ON access_logs;
CREATE POLICY logs_auth_failure_insert ON access_logs FOR INSERT
  WITH CHECK (
    user_id IS NULL AND action = 'login_failed'
    AND verification_status = 'failed' AND access_decision = 'denied'
  );
