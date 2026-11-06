-- Require an approved per-transaction request before a user can read banking data.
-- Customer assignment still scopes which customer rows they may request, and
-- sensitive transaction contents still require a fresh WebAuthn authorization.
-- Run as postgres/schema owner.

DROP POLICY IF EXISTS records_listing ON records;
CREATE POLICY records_listing ON records FOR SELECT USING (
  app_role() = 'admin' OR (
    customer_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM customer_accounts ca
      WHERE ca.customer_id = records.customer_id
        AND ca.user_id = app_user_id()
    )
    AND EXISTS (
      SELECT 1 FROM access_requests ar
      WHERE ar.record_id = records.id
        AND ar.user_id = app_user_id()
        AND ar.request_status = 'approved'
    )
    AND (
      sensitivity_level IN ('public','normal')
      OR app_has_fresh_authorization(id)
    )
  )
);
