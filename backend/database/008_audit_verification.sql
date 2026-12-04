-- 008: record device verification on audit events written by database triggers.
--
-- Record changes made with a single-use device authorization (protected content edits,
-- lowering a classification, deleting a protected record) were audited with
-- verification_status 'not_required'. The API sets app.authorization_hash only after
-- consume_record_authorization() has accepted and consumed the authorization in the same
-- transaction, so its presence identifies a verified change. Same trust model as the rest of
-- the policy: the context is set by the API, never by the client.

CREATE OR REPLACE FUNCTION audit_event(
  p_action TEXT, p_record_id BIGINT, p_target_user BIGINT, p_decision TEXT, p_details JSONB
) RETURNS VOID
LANGUAGE SQL SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.access_logs (user_id, record_id, target_user_id, action, verification_status, access_decision, details)
  VALUES (
    public.app_user_id(), p_record_id, p_target_user, p_action,
    CASE WHEN nullif(current_setting('app.authorization_hash', true), '') IS NOT NULL THEN 'verified' ELSE 'not_required' END,
    p_decision, coalesce(p_details, '{}'::jsonb))
$$;
REVOKE ALL ON FUNCTION audit_event(TEXT, BIGINT, BIGINT, TEXT, JSONB) FROM PUBLIC;
