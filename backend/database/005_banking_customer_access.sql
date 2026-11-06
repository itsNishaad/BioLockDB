-- Banking dataset fields and per-customer ownership for transaction rows.
-- Run as postgres/schema owner before importing the CSV.

ALTER TABLE records ADD COLUMN IF NOT EXISTS customer_id TEXT;
ALTER TABLE records ADD COLUMN IF NOT EXISTS external_id TEXT;

UPDATE records
SET customer_id = record_data->>'customer_id'
WHERE customer_id IS NULL AND record_data ? 'customer_id';

CREATE UNIQUE INDEX IF NOT EXISTS records_external_id_unique
  ON records(external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS records_customer_id_idx ON records(customer_id);

CREATE TABLE IF NOT EXISTS customer_accounts (
  customer_id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_accounts_user_idx ON customer_accounts(user_id);

ALTER TABLE customer_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_accounts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS customer_accounts_owner_or_admin ON customer_accounts;
CREATE POLICY customer_accounts_owner_or_admin ON customer_accounts FOR SELECT
  USING (user_id = app_user_id() OR app_role() = 'admin');
DROP POLICY IF EXISTS customer_accounts_admin_manage ON customer_accounts;
CREATE POLICY customer_accounts_admin_manage ON customer_accounts FOR ALL
  USING (app_role() = 'admin') WITH CHECK (app_role() = 'admin');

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

CREATE OR REPLACE VIEW record_catalog WITH (security_barrier=true) AS
  SELECT id,record_name,category,sensitivity_level,created_at,customer_id
  FROM records;
GRANT SELECT(id,record_name,category,sensitivity_level,created_at,customer_id)
  ON records TO biolock_catalog_owner;
ALTER VIEW record_catalog OWNER TO biolock_catalog_owner;
GRANT SELECT ON record_catalog TO biolock_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON customer_accounts TO biolock_app;
