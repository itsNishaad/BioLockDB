-- 009: explain why a record authorization was refused, so the audit log records the right
-- verification status.
--
-- consume_record_authorization() only answers true/false, and biolock_app cannot read
-- biometric_tokens.token_hash (by design), so the API logged every refused authorization that
-- had the right format as 'expired', including forged, replayed and wrong-record tokens.
-- This function classifies a refusal for the CURRENT user only. It reads nothing for other
-- users (their tokens are reported as 'unknown', exactly like a forged value), returns no token
-- data, changes nothing, and grants no new table access.
--
--   missing       no user context or no token supplied
--   unknown       no token with this hash belongs to the caller (forged, or another user's)
--   wrong_record  the caller's token was issued for a different record
--   used          already consumed (replay)
--   unbound       not bound to an authenticator (legacy token)
--   expired       past its lifetime and never used
--   valid         would be accepted

CREATE OR REPLACE FUNCTION record_authorization_status(p_record_id BIGINT, p_token_hash TEXT) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN public.app_user_id() IS NULL OR coalesce(p_token_hash, '') = '' THEN 'missing'
    WHEN t.id IS NULL THEN 'unknown'
    WHEN t.record_id IS DISTINCT FROM p_record_id THEN 'wrong_record'
    WHEN t.used_at IS NOT NULL THEN 'used'
    WHEN t.credential_id IS NULL THEN 'unbound'
    WHEN t.expires_at <= transaction_timestamp() THEN 'expired'
    ELSE 'valid'
  END
  FROM (SELECT 1) AS one
  LEFT JOIN public.biometric_tokens t
    ON t.token_hash = p_token_hash AND t.user_id = public.app_user_id()
$$;

REVOKE ALL ON FUNCTION record_authorization_status(BIGINT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_authorization_status(BIGINT, TEXT) TO biolock_app;
