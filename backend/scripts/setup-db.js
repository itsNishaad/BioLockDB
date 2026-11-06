import "dotenv/config";
import { readFile } from "node:fs/promises";
import pg from "pg";
const { Client } = pg;
if (!process.env.DATABASE_ADMIN_URL)
  throw new Error(
    "Set DATABASE_ADMIN_URL to an owner connection for schema setup. The API uses DATABASE_URL with the restricted biolock_app role.",
  );
const client = new Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await client.connect();
try {
  for (const file of [
    "database/001_schema.sql",
    "database/004_dashboard_policies.sql",
    "database/005_banking_customer_access.sql",
    "database/006_require_approved_transaction_request.sql",
    "database/002_seed.sql",
  ]) {
    await client.query(
      await readFile(new URL(`../${file}`, import.meta.url), "utf8"),
    );
    console.log(`Applied ${file}`);
  }
} finally {
  await client.end();
}
