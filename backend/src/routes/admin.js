import { Router } from "express";
import { withUserTransaction } from "../db.js";
import { badRequest, notFound } from "../lib/errors.js";
import { effectiveStatusSql } from "../lib/recordAccess.js";
import { COUNT_CAP, SqlParams, isoDate, likePrefix, oneOf, pagination, parseId } from "../lib/validate.js";
import { authenticate, requireAdmin } from "../middleware.js";

const router = Router();
router.use(authenticate, requireAdmin);

// Counting ~550k catalog rows takes about 2 s on a cold cache, so classification totals are
// cached for 5 minutes and concurrent requests share one query. Every admin write through the
// API invalidates the cache; only bulk imports run outside the API can leave it stale (≤5 min).
const CLASSIFICATION_TTL_MS = 5 * 60_000;
const classificationCache = { value: null, expiresAt: 0, inFlight: null };
async function classificationTotals(client) {
  if (classificationCache.value && classificationCache.expiresAt > Date.now()) return classificationCache.value;
  if (classificationCache.inFlight) return classificationCache.inFlight;
  classificationCache.inFlight = client
    .query("SELECT sensitivity_level AS level, count(*)::int AS n FROM record_catalog GROUP BY 1")
    .then(({ rows }) => {
      const value = Object.fromEntries(rows.map((row) => [row.level, row.n]));
      Object.assign(classificationCache, { value, expiresAt: Date.now() + CLASSIFICATION_TTL_MS });
      return value;
    })
    .finally(() => {
      classificationCache.inFlight = null;
    });
  return classificationCache.inFlight;
}
export const invalidateClassificationTotals = () => { classificationCache.expiresAt = 0; };

const RECORD_READ_ACTIONS = "('record_read','sensitive_record_read','record_update','record_delete')";

router.get("/overview", async (req, res) => {
  const data = await withUserTransaction(req.user, async (client) => {
    const users = await client.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE account_status = 'active')::int AS active,
        count(*) FILTER (WHERE account_status = 'disabled')::int AS disabled,
        count(*) FILTER (WHERE role = 'admin')::int AS admins,
        count(*) FILTER (WHERE last_login_at > now() - interval '30 days')::int AS signed_in_30d
      FROM users`);
    const requests = await client.query(
      `SELECT ${effectiveStatusSql("ar", "r.sensitivity_level")} AS status, count(*)::int AS n
       FROM access_requests ar LEFT JOIN record_catalog r ON r.id = ar.record_id GROUP BY 1`,
    );
    const events = await client.query(`SELECT
        count(*) FILTER (WHERE access_decision = 'denied' AND action IN ${RECORD_READ_ACTIONS} AND created_at > now() - interval '24 hours')::int AS denied_access_24h,
        count(*) FILTER (WHERE access_decision = 'denied' AND action IN ${RECORD_READ_ACTIONS} AND created_at > now() - interval '7 days')::int AS denied_access_7d,
        count(*) FILTER (WHERE action = 'sensitive_record_read' AND access_decision = 'granted' AND created_at > now() - interval '7 days')::int AS verified_reads_7d,
        count(*) FILTER (WHERE action = 'login_failed' AND created_at > now() - interval '24 hours')::int AS failed_logins_24h,
        count(*) FILTER (WHERE action = 'webauthn_authentication' AND access_decision = 'denied' AND created_at > now() - interval '7 days')::int AS failed_verifications_7d
      FROM access_logs`);
    const series = await client.query(`SELECT d::date AS day,
        count(l.id) FILTER (WHERE l.access_decision = 'granted')::int AS granted,
        count(l.id) FILTER (WHERE l.access_decision = 'denied')::int AS denied
      FROM generate_series(current_date - 13, current_date, interval '1 day') d
      LEFT JOIN access_logs l ON l.created_at >= d AND l.created_at < d + interval '1 day'
      GROUP BY d ORDER BY d`);
    const recent = await client.query(`SELECT l.id, l.action, l.record_id, l.access_decision, l.verification_status,
        l.created_at, l.rejection_reason, a.username AS actor_username, t.username AS target_username
      FROM access_logs l LEFT JOIN users a ON a.id = l.user_id LEFT JOIN users t ON t.id = l.target_user_id
      ORDER BY l.created_at DESC, l.id DESC LIMIT 8`);
    return {
      users: users.rows[0],
      records: await classificationTotals(client),
      requests: Object.fromEntries(requests.rows.map((row) => [row.status, row.n])),
      events: events.rows[0],
      activity: series.rows,
      recent: recent.rows,
    };
  });
  res.json(data);
});

// Security monitoring: counts and lists derived only from recorded events. Thresholds for
// "repeated" activity are fixed, documented rules, not risk scores.
const REPEATED_DENIAL_THRESHOLD = 3;
// Only attempts in which the actor themselves was refused count. Approval decisions
// (rejections, revocations) and a user's own cancellations are not denials of the actor.
const ACCESS_ATTEMPT_ACTIONS = `('record_read','sensitive_record_read','record_update','record_delete',
  'webauthn_authentication','reauthentication_failed','authenticator_registration_failed')`;
router.get("/security", async (req, res) => {
  const data = await withUserTransaction(req.user, async (client) => {
    const summary = await client.query(`SELECT
        count(*) FILTER (WHERE action = 'login_failed' AND created_at > now() - interval '24 hours')::int AS failed_logins_24h,
        count(*) FILTER (WHERE action = 'login_failed' AND created_at > now() - interval '7 days')::int AS failed_logins_7d,
        count(*) FILTER (WHERE action = 'login_failed' AND user_id IS NULL AND created_at > now() - interval '7 days')::int AS unknown_account_logins_7d,
        count(*) FILTER (WHERE action IN ${RECORD_READ_ACTIONS} AND access_decision = 'denied' AND created_at > now() - interval '7 days')::int AS denied_access_7d,
        count(*) FILTER (WHERE action = 'webauthn_authentication' AND access_decision = 'denied' AND created_at > now() - interval '7 days')::int AS failed_verifications_7d,
        count(*) FILTER (WHERE action = 'reauthentication_failed' AND created_at > now() - interval '7 days')::int AS failed_reauth_7d,
        count(*) FILTER (WHERE action IN ('authenticator_registered','authenticator_removed') AND created_at > now() - interval '7 days')::int AS authenticator_changes_7d,
        count(*) FILTER (WHERE action IN ('user_role_changed','user_status_changed','record_classification_changed') AND created_at > now() - interval '7 days')::int AS privileged_changes_7d
      FROM access_logs`);
    const tokens = await client.query(`SELECT
        count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS issued_7d,
        count(*) FILTER (WHERE used_at IS NOT NULL AND created_at > now() - interval '7 days')::int AS used_7d,
        count(*) FILTER (WHERE used_at IS NULL AND expires_at <= now() AND created_at > now() - interval '7 days')::int AS expired_unused_7d,
        count(*) FILTER (WHERE used_at IS NULL AND expires_at > now())::int AS outstanding
      FROM biometric_tokens`);
    const repeated = await client.query(
      `SELECT l.user_id, u.username, u.full_name, count(*)::int AS denials, max(l.created_at) AS last_at,
              array_agg(DISTINCT l.action) AS actions
       FROM access_logs l JOIN users u ON u.id = l.user_id
       WHERE l.access_decision = 'denied' AND l.action IN ${ACCESS_ATTEMPT_ACTIONS}
         AND l.created_at > now() - interval '24 hours'
       GROUP BY l.user_id, u.username, u.full_name HAVING count(*) >= $1
       ORDER BY denials DESC LIMIT 20`,
      [REPEATED_DENIAL_THRESHOLD],
    );
    const failedLogins = await client.query(`SELECT l.user_id, u.username, count(*)::int AS attempts, max(l.created_at) AS last_at
       FROM access_logs l LEFT JOIN users u ON u.id = l.user_id
       WHERE l.action = 'login_failed' AND l.created_at > now() - interval '7 days'
       GROUP BY l.user_id, u.username ORDER BY attempts DESC LIMIT 10`);
    const authenticatorActivity = await client.query(`SELECT l.id, l.action, l.access_decision, l.created_at, l.rejection_reason,
        l.details, a.username AS actor_username, t.username AS target_username
       FROM access_logs l LEFT JOIN users a ON a.id = l.user_id LEFT JOIN users t ON t.id = l.target_user_id
       WHERE l.action IN ('authenticator_registered','authenticator_removed','authenticator_registration_failed','webauthn_authentication','reauthentication_failed')
       ORDER BY l.created_at DESC, l.id DESC LIMIT 12`);
    const privileged = await client.query(`SELECT l.id, l.action, l.record_id, l.created_at, l.details,
        a.username AS actor_username, t.username AS target_username
       FROM access_logs l LEFT JOIN users a ON a.id = l.user_id LEFT JOIN users t ON t.id = l.target_user_id
       WHERE l.action IN ('user_role_changed','user_status_changed','record_classification_changed','record_deleted','customer_assigned','customer_unassigned','customer_reassigned')
       ORDER BY l.created_at DESC, l.id DESC LIMIT 12`);
    return {
      summary: { ...summary.rows[0], ...tokens.rows[0] },
      repeated_denials: { threshold: REPEATED_DENIAL_THRESHOLD, window_hours: 24, accounts: repeated.rows },
      failed_logins_by_account: failedLogins.rows,
      authenticator_activity: authenticatorActivity.rows,
      privileged_changes: privileged.rows,
    };
  });
  res.json(data);
});

// ---------------- customer assignment ----------------

router.get("/customer-accounts", async (req, res) => {
  const query = String(req.query.q || "").trim().toUpperCase().slice(0, 80);
  const data = await withUserTransaction(req.user, async (client) => {
    if (req.query.assigned === "true") {
      const { rows } = await client.query(`SELECT ca.customer_id, ca.user_id, ca.assigned_at, u.username, u.full_name,
          (SELECT count(*)::int FROM record_catalog r WHERE r.customer_id = ca.customer_id) AS transaction_count
        FROM customer_accounts ca JOIN users u ON u.id = ca.user_id ORDER BY ca.assigned_at DESC LIMIT 200`);
      return { customers: rows };
    }
    if (query.length < 3) return { customers: [], message: "Enter at least 3 characters of a customer ID." };
    const { rows } = await client.query(
      `SELECT m.customer_id, m.transaction_count, ca.user_id, ca.assigned_at, u.username, u.full_name
       FROM (SELECT r.customer_id, count(*)::int AS transaction_count FROM record_catalog r
             WHERE r.customer_id LIKE $1 GROUP BY r.customer_id ORDER BY r.customer_id LIMIT 50) m
       LEFT JOIN customer_accounts ca ON ca.customer_id = m.customer_id
       LEFT JOIN users u ON u.id = ca.user_id ORDER BY m.customer_id`,
      [likePrefix(query)],
    );
    return { customers: rows };
  });
  res.json(data);
});

router.patch("/customer-accounts/:customerId", async (req, res) => {
  const customerId = String(req.params.customerId || "").trim().toUpperCase();
  if (!/^[A-Z0-9._-]{1,80}$/.test(customerId)) throw badRequest("A valid customer ID is required.");
  const rawUser = req.body?.user_id;
  const userId = rawUser === null || rawUser === "" || rawUser === undefined ? null : parseId(rawUser, "User");
  const result = await withUserTransaction(req.user, async (client) => {
    const exists = await client.query("SELECT 1 FROM record_catalog WHERE customer_id = $1 LIMIT 1", [customerId]);
    if (!exists.rowCount) return { missingCustomer: true };
    if (!userId) {
      await client.query("DELETE FROM customer_accounts WHERE customer_id = $1", [customerId]);
      return { customer_id: customerId, user_id: null };
    }
    const { rows } = await client.query(
      `INSERT INTO customer_accounts(customer_id, user_id)
       SELECT $1, id FROM users WHERE id = $2 AND role = 'user'
       ON CONFLICT (customer_id) DO UPDATE SET user_id = EXCLUDED.user_id, assigned_at = now()
       RETURNING customer_id, user_id, assigned_at`,
      [customerId, userId],
    );
    return rows[0] || { missingUser: true };
  });
  if (result.missingCustomer) throw notFound("That customer ID was not found in the records.");
  if (result.missingUser) throw notFound("Select an existing standard user account.");
  res.json({ assignment: result });
});

// ---------------- audit log ----------------

const AUDIT_SELECT = `SELECT l.id, l.user_id, a.username AS actor_username, l.target_user_id, t.username AS target_username,
    l.record_id, r.record_name, l.action, l.verification_status, l.access_decision, l.rejection_reason, l.details, l.created_at
  FROM access_logs l
  LEFT JOIN users a ON a.id = l.user_id
  LEFT JOIN users t ON t.id = l.target_user_id
  LEFT JOIN record_catalog r ON r.id = l.record_id`;

router.get("/audit/logs", async (req, res) => {
  const { page, pageSize, offset } = pagination(req.query, { defaultSize: 50, maxSize: 200 });
  const params = new SqlParams();
  const where = [];
  const user = String(req.query.user || "").trim().toLowerCase().slice(0, 40);
  if (user) {
    const p = params.add(likePrefix(user));
    where.push(`(lower(a.username) LIKE ${p} OR lower(t.username) LIKE ${p})`);
  }
  if (req.query.record_id) where.push(`l.record_id = ${params.add(parseId(req.query.record_id))}`);
  if (req.query.action) where.push(`l.action = ${params.add(String(req.query.action).slice(0, 60))}`);
  if (req.query.decision) where.push(`l.access_decision = ${params.add(oneOf(req.query.decision, ["granted", "denied"], "Decision"))}`);
  if (req.query.verification)
    where.push(`l.verification_status = ${params.add(oneOf(req.query.verification, ["not_required", "verified", "failed", "expired"], "Verification"))}`);
  const from = isoDate(req.query.from, "From date");
  const to = isoDate(req.query.to, "To date");
  if (from) where.push(`l.created_at >= ${params.add(from)}`);
  if (to) where.push(`l.created_at < ${params.add(to)}`);
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const data = await withUserTransaction(req.user, async (client) => {
    const total = await client.query(
      `SELECT count(*)::int AS n FROM (SELECT 1 FROM (${AUDIT_SELECT} ${whereSql}) f LIMIT ${COUNT_CAP + 1}) c`,
      params.values,
    );
    const limit = params.add(pageSize);
    const skip = params.add(offset);
    const rows = await client.query(
      `${AUDIT_SELECT} ${whereSql} ORDER BY l.created_at DESC, l.id DESC LIMIT ${limit} OFFSET ${skip}`,
      params.values,
    );
    return { rows: rows.rows, total: total.rows[0].n };
  });
  res.json({ logs: data.rows, total: Math.min(data.total, COUNT_CAP), total_is_capped: data.total > COUNT_CAP, page, page_size: pageSize });
});

router.get("/audit/actions", async (req, res) => {
  const { rows } = await withUserTransaction(req.user, (client) =>
    client.query("SELECT action, count(*)::int AS n FROM access_logs GROUP BY action ORDER BY action"),
  );
  res.json({ actions: rows });
});

export default router;
