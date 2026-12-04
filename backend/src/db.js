import pg from "pg";
import { config } from "./config.js";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30000,
  ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: true } : undefined,
});

/**
 * Runs fn inside a transaction whose RLS context (app.user_id / app.user_role) is taken from
 * the server-verified user row, never from client input. Settings are transaction-local.
 */
export async function withUserTransaction(user, fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT set_config('app.user_id', $1, true), set_config('app.user_role', $2, true)",
      [user ? String(user.id) : "", user?.role || ""],
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Refuses to run the API as a role that bypasses row-level security. */
export async function assertRestrictedRole() {
  const { rows } = await pool.query(
    "SELECT current_user AS role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user",
  );
  const role = rows[0];
  if (!role || role.rolsuper || role.rolbypassrls)
    throw new Error(
      `DATABASE_URL connects as "${role?.role}", which bypasses row-level security. Use the restricted biolock_app role.`,
    );
  return role.role;
}
