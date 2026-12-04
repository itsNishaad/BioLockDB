import { Router } from "express";
import { withUserTransaction } from "../db.js";
import { effectiveStatusSql } from "../lib/recordAccess.js";
import { authenticate } from "../middleware.js";

const router = Router();
router.use(authenticate);

// GET /api/dashboard — the signed-in user's own summary; every figure comes from the database
// under the user's RLS context.
router.get("/", async (req, res) => {
  const data = await withUserTransaction(req.user, async (client) => {
    const scope = await client.query(
      "SELECT coalesce(array_agg(customer_id), '{}') AS ids FROM customer_accounts WHERE user_id = $1",
      [req.user.id],
    );
    const records = await client.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE sensitivity_level IN ('public','normal'))::int AS open,
        count(*) FILTER (WHERE sensitivity_level = 'sensitive')::int AS sensitive,
        count(*) FILTER (WHERE sensitivity_level = 'highly_sensitive')::int AS highly_sensitive,
        count(DISTINCT customer_id)::int AS customers
      FROM record_catalog r
      WHERE r.customer_id = ANY($1::text[]) OR r.sensitivity_level = 'public'`, [scope.rows[0].ids]);
    const requests = await client.query(
      `SELECT ${effectiveStatusSql("ar", "r.sensitivity_level")} AS status, count(*)::int AS n
       FROM access_requests ar LEFT JOIN record_catalog r ON r.id = ar.record_id
       WHERE ar.user_id = $1 GROUP BY 1`,
      [req.user.id],
    );
    const ready = await client.query(
      // One row per record: the latest approved request. Earlier rejected or revoked requests
      // for the same record must not appear (the approval check is per record, not per request).
      `SELECT record_id, record_name, sensitivity_level, expires_at FROM (
         SELECT DISTINCT ON (ar.record_id) ar.record_id, r.record_name, r.sensitivity_level, ar.expires_at, ar.decided_at
         FROM access_requests ar JOIN record_catalog r ON r.id = ar.record_id
         WHERE ar.user_id = $1 AND ar.request_status = 'approved'
           AND app_has_valid_approval(ar.record_id, r.sensitivity_level)
         ORDER BY ar.record_id, ar.decided_at DESC NULLS LAST, ar.id DESC) ready
       ORDER BY decided_at DESC NULLS LAST LIMIT 5`,
      [req.user.id],
    );
    const authenticators = await client.query(
      "SELECT count(*)::int AS n, max(last_used_at) AS last_used_at FROM webauthn_credentials WHERE user_id = $1",
      [req.user.id],
    );
    const recentlyAccessed = await client.query(
      `SELECT DISTINCT ON (l.record_id) l.record_id, r.record_name, r.category, r.sensitivity_level, l.created_at, l.verification_status
       FROM access_logs l JOIN record_catalog r ON r.id = l.record_id
       WHERE l.user_id = $1 AND l.access_decision = 'granted' AND l.action IN ('record_read','sensitive_record_read')
       ORDER BY l.record_id, l.created_at DESC`,
      [req.user.id],
    );
    const activity = await client.query(
      `SELECT l.id, l.action, l.record_id, l.access_decision, l.verification_status, l.rejection_reason, l.created_at
       FROM access_logs l WHERE l.user_id = $1 OR l.target_user_id = $1
       ORDER BY l.created_at DESC, l.id DESC LIMIT 8`,
      [req.user.id],
    );
    const month = await client.query(
      `SELECT count(*) FILTER (WHERE access_decision = 'granted')::int AS granted,
              count(*) FILTER (WHERE access_decision = 'denied')::int AS denied
       FROM access_logs WHERE user_id = $1 AND action IN ('record_read','sensitive_record_read')
         AND created_at >= date_trunc('month', now())`,
      [req.user.id],
    );
    return {
      records: records.rows[0],
      requests: Object.fromEntries(requests.rows.map((row) => [row.status, row.n])),
      ready_to_verify: ready.rows,
      authenticators: authenticators.rows[0],
      recently_accessed: recentlyAccessed.rows
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .slice(0, 5),
      activity: activity.rows,
      reads_this_month: month.rows[0],
    };
  });
  res.json(data);
});

export default router;
