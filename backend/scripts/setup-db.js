import "dotenv/config";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;
if (!process.env.DATABASE_ADMIN_URL)
  throw new Error(
    "Set DATABASE_ADMIN_URL to an owner connection for schema setup. The API uses DATABASE_URL with the restricted biolock_app role.",
  );

// Applied in order, each at most once. 003 is superseded by 001 and is not listed.
const MIGRATIONS = [
  "001_schema.sql",
  "004_dashboard_policies.sql",
  "005_banking_customer_access.sql",
  "006_require_approved_transaction_request.sql",
  "002_seed.sql",
  "007_security_hardening.sql",
  "008_audit_verification.sql",
  "009_authorization_status.sql",
];
// Installations created before migration tracking already contain these.
const PRE_TRACKING_BASELINE = MIGRATIONS.slice(0, 5);

const client = new Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await client.connect();
try {
  await client.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
  );
  await client.query("REVOKE ALL ON schema_migrations FROM PUBLIC");
  const { rows } = await client.query("SELECT filename FROM schema_migrations");
  const applied = new Set(rows.map((row) => row.filename));

  if (!applied.size) {
    const { rows: existing } = await client.query("SELECT to_regclass('public.users') IS NOT NULL AS present");
    if (existing[0].present) {
      for (const file of PRE_TRACKING_BASELINE) {
        await client.query("INSERT INTO schema_migrations(filename) VALUES($1) ON CONFLICT DO NOTHING", [file]);
        applied.add(file);
      }
      console.log("Existing installation detected: recorded migrations 001–006 as already applied.");
    }
  }

  for (const file of MIGRATIONS) {
    if (applied.has(file)) continue;
    const started = Date.now();
    await client.query(await readFile(new URL(`../database/${file}`, import.meta.url), "utf8"));
    await client.query("INSERT INTO schema_migrations(filename) VALUES($1)", [file]);
    console.log(`Applied ${file} (${Date.now() - started} ms)`);
  }
  console.log("Database schema is up to date.");
} finally {
  await client.end();
}
