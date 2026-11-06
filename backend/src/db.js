import pg from 'pg'
const { Pool } = pg
export const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30000, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: true } : undefined })
export async function withUserTransaction(user, fn) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.user_id', $1, true), set_config('app.user_role', $2, true)", [String(user.id), user.role])
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
}
