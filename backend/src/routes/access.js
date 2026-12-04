import { Router } from "express";
import { withUserTransaction } from "../db.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { effectiveStatusSql } from "../lib/recordAccess.js";
import { COUNT_CAP, SqlParams, likePrefix, oneOf, pagination, parseId, text } from "../lib/validate.js";
import { authenticate, requireAdmin } from "../middleware.js";

const router = Router();
router.use(authenticate);

const REQUEST_STATUSES = ["pending", "approved", "rejected", "revoked", "cancelled", "expired", "used"];
const EXPIRY_HOURS = [1, 8, 24, 72, 168, 720];
const HIGHLY_SENSITIVE_MAX_HOURS = 24;

const REQUEST_SELECT = `
  SELECT ar.id, ar.user_id, u.username, u.full_name, ar.record_id, r.record_name, r.category,
         r.sensitivity_level, ar.request_reason, ar.request_status, ar.created_at, ar.decided_at,
         ar.decision_note, ar.expires_at, ar.consumed_at, ar.decided_by, d.username AS decided_by_username,
         ${effectiveStatusSql("ar", "r.sensitivity_level")} AS effective_status
  FROM access_requests ar
  LEFT JOIN record_catalog r ON r.id = ar.record_id
  LEFT JOIN users u ON u.id = ar.user_id
  LEFT JOIN users d ON d.id = ar.decided_by`;

// POST /api/access/request — create a request for a protected record in the user's scope.
router.post("/request", async (req, res) => {
  const recordId = parseId(req.body?.record_id);
  const reason = text(req.body?.request_reason, { label: "Reason", min: 10, max: 2000 });
  const result = await withUserTransaction(req.user, async (client) => {
    const { rows } = await client.query(
      `SELECT r.id, r.sensitivity_level, app_has_valid_approval(r.id, r.sensitivity_level) AS approved,
              EXISTS (SELECT 1 FROM access_requests x WHERE x.record_id = r.id AND x.user_id = $2 AND x.request_status = 'pending') AS pending
       FROM record_catalog r WHERE r.id = $1`,
      [recordId, req.user.id],
    );
    const record = rows[0];
    if (!record) throw notFound("Record not found or not available to your account.");
    if (record.pending) throw conflict("A request for this record is already waiting for review.", "REQUEST_PENDING");
    if (record.approved) throw conflict("You already have a valid approval for this record.", "ALREADY_APPROVED");
    if (!["sensitive", "highly_sensitive"].includes(record.sensitivity_level))
      throw conflict("This record does not require an access request.", "REQUEST_NOT_REQUIRED");
    // RLS re-checks ownership, scope and classification; the trigger forces status 'pending'.
    const inserted = await client.query(
      "INSERT INTO access_requests(user_id, record_id, request_reason) VALUES ($1, $2, $3) RETURNING id",
      [req.user.id, recordId, reason],
    );
    return (await client.query(`${REQUEST_SELECT} WHERE ar.id = $1`, [inserted.rows[0].id])).rows[0];
  });
  res.status(201).json({ request: result });
});

// GET /api/access/requests — the caller's requests (admins: all requests), filterable.
router.get("/requests", async (req, res) => {
  const isAdmin = req.user.role === "admin";
  const { page, pageSize, offset } = pagination(req.query, { defaultSize: 25, maxSize: 100 });
  const params = new SqlParams();
  const where = [];
  if (!isAdmin || req.query.mine === "true") where.push(`ar.user_id = ${params.add(req.user.id)}`);
  const status = String(req.query.status || "");
  if (status) where.push(`(${effectiveStatusSql("ar", "r.sensitivity_level")}) = ${params.add(oneOf(status, REQUEST_STATUSES, "Status"))}`);
  const search = String(req.query.q || "").trim().slice(0, 80);
  if (search && isAdmin) {
    const p = params.add(likePrefix(search.toLowerCase()));
    const upper = params.add(likePrefix(search.toUpperCase()));
    where.push(`(lower(u.username) LIKE ${p} OR r.record_name LIKE ${upper})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const data = await withUserTransaction(req.user, async (client) => {
    const filtered = `${REQUEST_SELECT} ${whereSql}`;
    const counts = await client.query(
      `SELECT count(*)::int AS total FROM (SELECT 1 FROM (${filtered}) f LIMIT ${COUNT_CAP + 1}) c`,
      params.values,
    );
    const limit = params.add(pageSize);
    const skip = params.add(offset);
    const rows = await client.query(
      `${filtered} ORDER BY (ar.request_status = 'pending') DESC, ar.created_at DESC, ar.id DESC LIMIT ${limit} OFFSET ${skip}`,
      params.values,
    );
    const summary = await client.query(
      `SELECT effective_status AS status, count(*)::int AS n FROM (${REQUEST_SELECT}
        ${!isAdmin || req.query.mine === "true" ? "WHERE ar.user_id = $1" : ""}) s GROUP BY 1`,
      !isAdmin || req.query.mine === "true" ? [req.user.id] : [],
    );
    return { rows: rows.rows, total: counts.rows[0].total, summary: summary.rows };
  });
  res.json({
    requests: data.rows,
    total: Math.min(data.total, COUNT_CAP),
    total_is_capped: data.total > COUNT_CAP,
    page,
    page_size: pageSize,
    summary: Object.fromEntries(data.summary.map((row) => [row.status, row.n])),
  });
});

// GET /api/access/requests/:id — request detail with its decision history.
router.get("/requests/:id", async (req, res) => {
  const id = parseId(req.params.id, "Request");
  const data = await withUserTransaction(req.user, async (client) => {
    const { rows } = await client.query(`${REQUEST_SELECT} WHERE ar.id = $1`, [id]);
    const request = rows[0];
    if (!request) return null;
    const history = await client.query(
      `SELECT l.id, l.action, l.access_decision, l.created_at, l.details, a.username AS actor_username
       FROM access_logs l LEFT JOIN users a ON a.id = l.user_id
       WHERE l.details ->> 'request_id' = $1 ORDER BY l.created_at, l.id`,
      [id],
    );
    const previous = await client.query(
      `${REQUEST_SELECT} WHERE ar.user_id = $1 AND ar.record_id = $2 AND ar.id <> $3 ORDER BY ar.created_at DESC LIMIT 20`,
      [request.user_id, request.record_id, id],
    );
    return { request, history: history.rows, previous: previous.rows };
  });
  if (!data) throw notFound("Request not found.");
  res.json(data);
});

// POST /api/access/requests/:id/cancel — requester withdraws a pending request.
router.post("/requests/:id/cancel", async (req, res) => {
  const id = parseId(req.params.id, "Request");
  const { rowCount } = await withUserTransaction(req.user, (client) =>
    client.query(
      "UPDATE access_requests SET request_status = 'cancelled' WHERE id = $1 AND user_id = $2 AND request_status = 'pending'",
      [id, req.user.id],
    ),
  );
  if (!rowCount) throw notFound("Pending request not found.");
  res.json({ request: { id, request_status: "cancelled" } });
});

// PATCH /api/access/requests/:id — administrator decision: approve, reject or revoke.
router.patch("/requests/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "Request");
  const status = oneOf(req.body?.request_status, ["approved", "rejected", "revoked"], "Decision");
  const note = text(req.body?.decision_note, { label: "Decision note", max: 1000, optional: true });
  let expiresAt = null;
  let hours = null;
  if (status === "approved" && req.body?.expires_in_hours != null) {
    hours = Number(req.body.expires_in_hours);
    oneOf(hours, EXPIRY_HOURS, "Approval duration (hours)");
    expiresAt = new Date(Date.now() + hours * 3_600_000).toISOString();
  }
  const from = status === "revoked" ? "approved" : "pending";
  const row = await withUserTransaction(req.user, async (client) => {
    if (hours > HIGHLY_SENSITIVE_MAX_HOURS) {
      // The database caps these approvals at 24 hours; refuse instead of silently shortening.
      const { rows } = await client.query(
        "SELECT r.sensitivity_level FROM access_requests ar JOIN record_catalog r ON r.id = ar.record_id WHERE ar.id = $1",
        [id],
      );
      if (rows[0]?.sensitivity_level === "highly_sensitive")
        throw badRequest(`Highly sensitive approvals can last at most ${HIGHLY_SENSITIVE_MAX_HOURS} hours.`, "APPROVAL_TOO_LONG");
    }
    // The guard trigger records the decider and time, enforces valid transitions, and caps
    // highly sensitive approvals at 24 hours.
    const { rowCount } = await client.query(
      `UPDATE access_requests SET request_status = $1, decision_note = $2,
              expires_at = CASE WHEN $1 = 'approved' THEN $3::timestamptz ELSE expires_at END
       WHERE id = $4 AND request_status = $5`,
      [status, note, expiresAt, id, from],
    );
    if (!rowCount) return null;
    return (await client.query(`${REQUEST_SELECT} WHERE ar.id = $1`, [id])).rows[0];
  });
  if (!row) throw notFound(status === "revoked" ? "Approved request not found." : "Pending request not found.");
  res.json({ request: row });
});

// GET /api/access/history — the caller's own security events (and events about them).
router.get("/history", async (req, res) => {
  const { page, pageSize, offset } = pagination(req.query, { defaultSize: 25, maxSize: 100 });
  const params = new SqlParams();
  const self = params.add(req.user.id);
  const where = [`(l.user_id = ${self} OR l.target_user_id = ${self})`];
  const decision = String(req.query.decision || "");
  if (decision) where.push(`l.access_decision = ${params.add(oneOf(decision, ["granted", "denied"], "Decision"))}`);
  const recordId = req.query.record_id ? parseId(req.query.record_id) : null;
  if (recordId) where.push(`l.record_id = ${params.add(recordId)}`);
  const whereSql = `WHERE ${where.join(" AND ")}`;
  const data = await withUserTransaction(req.user, async (client) => {
    const total = await client.query(
      `SELECT count(*)::int AS n FROM (SELECT 1 FROM access_logs l ${whereSql} LIMIT ${COUNT_CAP + 1}) c`,
      params.values,
    );
    const limit = params.add(pageSize);
    const skip = params.add(offset);
    const rows = await client.query(
      `SELECT l.id, l.record_id, r.record_name, r.sensitivity_level, l.action, l.verification_status,
              l.access_decision, l.rejection_reason, l.created_at, l.details,
              (l.user_id IS DISTINCT FROM ${self}) AS by_other, a.username AS actor_username
       FROM access_logs l
       LEFT JOIN record_catalog r ON r.id = l.record_id
       LEFT JOIN users a ON a.id = l.user_id
       ${whereSql} ORDER BY l.created_at DESC, l.id DESC LIMIT ${limit} OFFSET ${skip}`,
      params.values,
    );
    return { rows: rows.rows, total: total.rows[0].n };
  });
  res.json({ logs: data.rows, total: Math.min(data.total, COUNT_CAP), total_is_capped: data.total > COUNT_CAP, page, page_size: pageSize });
});

export default router;
