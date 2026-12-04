import { Router } from "express";
import bcrypt from "bcrypt";
import { withUserTransaction } from "../db.js";
import { conflict, forbidden, notFound } from "../lib/errors.js";
import { COUNT_CAP, SqlParams, email, likePrefix, newPassword, oneOf, pagination, parseId, text, username } from "../lib/validate.js";
import { authenticate, publicUser, requireAdmin } from "../middleware.js";

const router = Router();
router.use(authenticate);

const LIST_COLUMNS = `u.id, u.full_name, u.username, u.email, u.role, u.account_status, u.created_at, u.last_login_at,
  (SELECT count(*)::int FROM webauthn_credentials c WHERE c.user_id = u.id) AS authenticator_count,
  (SELECT count(*)::int FROM customer_accounts ca WHERE ca.user_id = u.id) AS customer_count`;

router.get("/", requireAdmin, async (req, res) => {
  const { page, pageSize, offset } = pagination(req.query, { defaultSize: 25, maxSize: 200 });
  const params = new SqlParams();
  const where = [];
  const search = String(req.query.q || "").trim().slice(0, 80).toLowerCase();
  if (search) {
    const p = params.add(likePrefix(search));
    const contains = params.add(`%${search.replace(/[\\%_]/g, "\\$&")}%`);
    where.push(`(lower(u.username) LIKE ${p} OR lower(u.email) LIKE ${p} OR lower(u.full_name) LIKE ${contains})`);
  }
  if (req.query.role) where.push(`u.role = ${params.add(oneOf(req.query.role, ["user", "admin"], "Role"))}`);
  if (req.query.status) where.push(`u.account_status = ${params.add(oneOf(req.query.status, ["active", "disabled"], "Status"))}`);
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const data = await withUserTransaction(req.user, async (client) => {
    const total = await client.query(`SELECT count(*)::int AS n FROM users u ${whereSql}`, params.values);
    const limit = params.add(pageSize);
    const skip = params.add(offset);
    const rows = await client.query(
      `SELECT ${LIST_COLUMNS} FROM users u ${whereSql} ORDER BY u.created_at DESC, u.id DESC LIMIT ${limit} OFFSET ${skip}`,
      params.values,
    );
    return { rows: rows.rows, total: total.rows[0].n };
  });
  res.json({ users: data.rows, total: Math.min(data.total, COUNT_CAP), page, page_size: pageSize });
});

// Admin-created accounts start as users; an admin role is applied in the same transaction
// (the guard trigger and audit trigger record it).
router.post("/", requireAdmin, async (req, res) => {
  const body = req.body || {};
  const input = {
    full_name: text(body.full_name, { label: "Full name", max: 160 }),
    username: username(body.username),
    email: email(body.email),
    role: oneOf(body.role || "user", ["user", "admin"], "Role"),
  };
  const password = newPassword(body.password, { usernameValue: input.username });
  const hash = await bcrypt.hash(password, 12);
  try {
    const user = await withUserTransaction(req.user, async (client) => {
      const { rows } = await client.query("SELECT * FROM register_app_user($1, $2, $3, $4)", [
        input.full_name, input.username, input.email, hash,
      ]);
      if (input.role === "admin") await client.query("UPDATE users SET role = 'admin' WHERE id = $1", [rows[0].id]);
      return (await client.query(`SELECT ${LIST_COLUMNS} FROM users u WHERE u.id = $1`, [rows[0].id])).rows[0];
    });
    res.status(201).json({ user });
  } catch (error) {
    if (error.code === "23505") throw conflict("That username or email is already registered.");
    throw error;
  }
});

router.get("/:id", async (req, res) => {
  const id = parseId(req.params.id, "User");
  const isAdmin = req.user.role === "admin";
  if (!isAdmin && String(req.user.id) !== id) throw forbidden("Access denied.");
  const data = await withUserTransaction(req.user, async (client) => {
    const { rows } = await client.query(`SELECT ${LIST_COLUMNS} FROM users u WHERE u.id = $1`, [id]);
    if (!rows[0]) return null;
    const [credentials, customers, requests, activity] = await Promise.all([
      client.query(
        "SELECT id, nickname, device_type, backed_up, created_at, last_used_at FROM webauthn_credentials WHERE user_id = $1 ORDER BY created_at DESC",
        [id],
      ),
      client.query(
        `SELECT ca.customer_id, ca.assigned_at,
                (SELECT count(*)::int FROM record_catalog r WHERE r.customer_id = ca.customer_id) AS transaction_count
         FROM customer_accounts ca WHERE ca.user_id = $1 ORDER BY ca.assigned_at DESC`,
        [id],
      ),
      client.query("SELECT request_status AS status, count(*)::int AS n FROM access_requests WHERE user_id = $1 GROUP BY 1", [id]),
      client.query(
        `SELECT l.id, l.action, l.record_id, l.access_decision, l.verification_status, l.created_at, l.rejection_reason,
                a.username AS actor_username
         FROM access_logs l LEFT JOIN users a ON a.id = l.user_id
         WHERE l.user_id = $1 OR l.target_user_id = $1 ORDER BY l.created_at DESC, l.id DESC LIMIT 15`,
        [id],
      ),
    ]);
    return {
      user: rows[0],
      authenticators: credentials.rows,
      customers: customers.rows,
      request_summary: Object.fromEntries(requests.rows.map((row) => [row.status, row.n])),
      activity: activity.rows,
    };
  });
  if (!data) throw notFound("User not found.");
  res.json(data);
});

router.patch("/:id/profile", async (req, res) => {
  const id = parseId(req.params.id, "User");
  if (String(req.user.id) !== id) throw forbidden("You may only update your own profile.");
  const fullName = text(req.body?.full_name, { label: "Full name", max: 160 });
  const emailValue = email(req.body?.email);
  try {
    const { rows } = await withUserTransaction(req.user, (client) =>
      client.query(
        "UPDATE users SET full_name = $1, email = $2 WHERE id = $3 RETURNING id, full_name, username, email, role, account_status, created_at, last_login_at",
        [fullName, emailValue, req.user.id],
      ),
    );
    res.json({ user: publicUser(rows[0]) });
  } catch (error) {
    if (error.code === "23505") throw conflict("That email is already in use.");
    throw error;
  }
});

// Administrators edit other accounts. Role and status rules (no self-change, at least one
// active admin) are enforced by the users_guard trigger in PostgreSQL.
router.put("/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "User");
  const fullName = text(req.body?.full_name, { label: "Full name", max: 160 });
  const role = oneOf(req.body?.role, ["user", "admin"], "Role");
  const emailValue = req.body?.email !== undefined ? email(req.body.email) : null;
  try {
    const { rows } = await withUserTransaction(req.user, (client) =>
      client.query(
        `UPDATE users SET full_name = $1, role = $2, email = coalesce($3, email) WHERE id = $4
         RETURNING id, full_name, username, email, role, account_status, created_at, last_login_at`,
        [fullName, role, emailValue, id],
      ),
    );
    if (!rows[0]) throw notFound("User not found.");
    res.json({ user: publicUser(rows[0]) });
  } catch (error) {
    if (error.code === "23505") throw conflict("That email is already in use.");
    throw error;
  }
});

router.patch("/:id/status", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "User");
  const status = oneOf(req.body?.account_status, ["active", "disabled"], "Account status");
  const { rows } = await withUserTransaction(req.user, (client) =>
    client.query("UPDATE users SET account_status = $1 WHERE id = $2 RETURNING id, account_status", [status, id]),
  );
  if (!rows[0]) throw notFound("User not found.");
  res.json({ user: rows[0] });
});

// Admin reset of a user's authenticators (e.g. lost device). Tokens cascade; audited by trigger.
router.delete("/:id/authenticators", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id, "User");
  if (String(req.user.id) === id) throw forbidden("Manage your own authenticators from Security settings.");
  const { rowCount } = await withUserTransaction(req.user, (client) =>
    client.query("DELETE FROM webauthn_credentials WHERE user_id = $1", [id]),
  );
  res.json({ removed: rowCount });
});

export default router;
