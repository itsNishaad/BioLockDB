import { Router } from "express";
import { createHash } from "node:crypto";
import { withUserTransaction } from "../db.js";
import { logEvent, logEventSeparately } from "../lib/audit.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import {
  ACCESS_STATES,
  accessStateSql,
  effectiveStatusSql,
  latestRequestJoin,
  requirements,
} from "../lib/recordAccess.js";
import {
  COUNT_CAP,
  SENSITIVITY_LEVELS,
  SqlParams,
  isProtected,
  likePrefix,
  oneOf,
  pagination,
  parseId,
  text,
} from "../lib/validate.js";
import { authenticate, requireAdmin } from "../middleware.js";
import { invalidateClassificationTotals } from "./admin.js";

const router = Router();
router.use(authenticate);

const META_COLUMNS = "r.id, r.record_name, r.category, r.sensitivity_level, r.created_at, r.updated_at, r.customer_id";

/** Builds the WHERE clause for catalog listings. Every value is parameterized. */
async function catalogFilters(client, user, query, params) {
  const isAdmin = user.role === "admin";
  const where = [];
  if (!isAdmin) {
    // Performance hint only; record_catalog already restricts rows to the caller's scope.
    const { rows } = await client.query(
      "SELECT coalesce(array_agg(customer_id), '{}') AS ids FROM customer_accounts WHERE user_id = $1",
      [user.id],
    );
    where.push(`(r.customer_id = ANY(${params.add(rows[0].ids)}::text[]) OR r.sensitivity_level = 'public')`);
  }
  const sensitivity = String(query.sensitivity || "");
  if (sensitivity) where.push(`r.sensitivity_level = ${params.add(oneOf(sensitivity, SENSITIVITY_LEVELS, "Sensitivity"))}`);
  const category = String(query.category || "").trim();
  if (category) where.push(`r.category = ${params.add(category.slice(0, 80))}`);
  const customer = String(query.customer || "").trim().toUpperCase();
  if (customer && isAdmin) where.push(`r.customer_id = ${params.add(customer.slice(0, 80))}`);
  if (query.unassigned === "true" && isAdmin) where.push("r.customer_id IS NULL");

  const search = String(query.q || "").trim().slice(0, 80);
  if (search) {
    const exact = params.add(likePrefix(search));
    const upper = params.add(likePrefix(search.toUpperCase()));
    where.push(`(r.record_name LIKE ${exact} OR r.record_name LIKE ${upper} OR r.customer_id LIKE ${upper})`);
  }
  return { where: where.length ? `WHERE ${where.join(" AND ")}` : "", hasSearch: Boolean(search) };
}

function toListRecord(row, isAdmin) {
  return {
    id: row.id,
    record_name: row.record_name,
    category: row.category,
    sensitivity_level: row.sensitivity_level,
    customer_id: row.customer_id,
    created_at: row.created_at,
    access: {
      state: row.access_state,
      requirements: requirements(row.sensitivity_level, isAdmin),
      request_status: row.request_status || null,
      request_expires_at: row.request_expires_at || null,
    },
  };
}

// GET /api/records — metadata listing (never returns record_data).
router.get("/", async (req, res) => {
  const user = req.user;
  const isAdmin = user.role === "admin";
  const { page, pageSize, offset } = pagination(req.query, { defaultSize: 25, maxSize: 100 });
  const sort = req.query.sort === "id" ? "r.id" : "r.created_at";
  const dir = req.query.dir === "asc" ? "ASC" : "DESC";
  const state = String(req.query.state || "");
  if (state) oneOf(state, ACCESS_STATES, "Access state");

  const result = await withUserTransaction(user, async (client) => {
    const params = new SqlParams();
    const { where, hasSearch } = await catalogFilters(client, user, req.query, params);
    const stateFilter = state && !isAdmin ? `WHERE m.access_state = ${params.add(state)}` : "";
    // Searches are collected first through the prefix indexes, then sorted and paged.
    const matched = `SELECT ${META_COLUMNS}, ${accessStateSql(isAdmin)} AS access_state FROM record_catalog r ${where}`;
    const source = hasSearch || stateFilter
      ? `WITH m AS MATERIALIZED (${matched}) SELECT * FROM m ${stateFilter}`
      : matched;
    const order = sort === "r.id" ? `id ${dir}` : `created_at ${dir}, id ${dir}`;
    const outerOrder = sort === "r.id" ? `p.id ${dir}` : `p.created_at ${dir}, p.id ${dir}`;
    const limit = params.add(pageSize);
    const skip = params.add(offset);
    const page_rows = await client.query(
      `SELECT p.*, ${effectiveStatusSql("lr", "p.sensitivity_level")} AS request_status, lr.expires_at AS request_expires_at
       FROM (SELECT * FROM (${source}) s ORDER BY ${order} LIMIT ${limit} OFFSET ${skip}) p
       LEFT JOIN LATERAL (
         SELECT ar.request_status, ar.expires_at, ar.consumed_at FROM access_requests ar
         WHERE ar.record_id = p.id AND ar.user_id = app_user_id()
         ORDER BY ar.created_at DESC, ar.id DESC LIMIT 1) lr ON true
       ORDER BY ${outerOrder}`,
      params.values,
    );
    const countParams = params.values.slice(0, -2);
    const counted = await client.query(
      `SELECT count(*)::int AS total FROM (SELECT 1 FROM (${source}) s LIMIT ${COUNT_CAP + 1}) c`,
      countParams,
    );
    return { rows: page_rows.rows, total: counted.rows[0].total };
  });

  res.json({
    records: result.rows.map((row) => toListRecord(row, isAdmin)),
    total: Math.min(result.total, COUNT_CAP),
    total_is_capped: result.total > COUNT_CAP,
    page,
    page_size: pageSize,
  });
});

// GET /api/records/categories — distinct categories in the caller's scope.
const categoryCache = { value: null, expiresAt: 0 };
router.get("/categories", async (req, res) => {
  const isAdmin = req.user.role === "admin";
  if (isAdmin && categoryCache.value && categoryCache.expiresAt > Date.now())
    return res.json({ categories: categoryCache.value });
  const categories = await withUserTransaction(req.user, async (client) => {
    if (isAdmin) {
      // Loose index scan: one index probe per distinct category instead of a 550k-row scan.
      const { rows } = await client.query(`WITH RECURSIVE t AS (
          SELECT min(category) AS c FROM record_catalog
          UNION ALL SELECT (SELECT min(category) FROM record_catalog WHERE category > t.c) FROM t WHERE t.c IS NOT NULL)
        SELECT c AS category FROM t WHERE c IS NOT NULL`);
      return rows.map((row) => row.category);
    }
    const { rows } = await client.query(
      `SELECT DISTINCT category FROM record_catalog r
       WHERE r.customer_id = ANY((SELECT coalesce(array_agg(customer_id), '{}') FROM customer_accounts WHERE user_id = $1)::text[])
          OR r.sensitivity_level = 'public'
       ORDER BY 1`,
      [req.user.id],
    );
    return rows.map((row) => row.category);
  });
  if (isAdmin) Object.assign(categoryCache, { value: categories, expiresAt: Date.now() + 300_000 });
  res.json({ categories });
});

/** Metadata and the caller's access state for one record, or null if outside their scope. */
async function loadStatus(client, user, id) {
  const isAdmin = user.role === "admin";
  const { rows } = await client.query(
    `SELECT ${META_COLUMNS}, ${accessStateSql(isAdmin)} AS access_state,
            lr.id AS request_id, ${effectiveStatusSql("lr", "r.sensitivity_level")} AS request_status,
            lr.expires_at AS request_expires_at, lr.decided_at AS request_decided_at,
            lr.created_at AS request_created_at, lr.decision_note AS request_decision_note,
            (SELECT count(*)::int FROM webauthn_credentials c WHERE c.user_id = app_user_id()) AS authenticator_count
     FROM record_catalog r ${latestRequestJoin}
     WHERE r.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    record: {
      id: row.id,
      record_name: row.record_name,
      category: row.category,
      sensitivity_level: row.sensitivity_level,
      customer_id: row.customer_id,
      created_at: row.created_at,
      updated_at: row.updated_at,
    },
    access: {
      state: row.access_state,
      requirements: requirements(row.sensitivity_level, isAdmin),
      authenticator_count: row.authenticator_count,
      request: row.request_id
        ? {
            id: row.request_id,
            status: row.request_status,
            created_at: row.request_created_at,
            decided_at: row.request_decided_at,
            expires_at: row.request_expires_at,
            decision_note: row.request_decision_note,
          }
        : null,
    },
  };
}

const NOT_AVAILABLE = "Record not found or not available to your account.";

// GET /api/records/:id/status — what the caller needs before the record can be opened.
router.get("/:id/status", async (req, res) => {
  const id = parseId(req.params.id);
  const status = await withUserTransaction(req.user, (client) => loadStatus(client, req.user, id));
  if (!status) throw notFound(NOT_AVAILABLE);
  res.json(status);
});

function deniedFor(status) {
  if (status.access.state === "pending")
    return { code: "APPROVAL_PENDING", message: "Your access request is waiting for administrator approval." };
  if (status.access.state === "approval_required")
    return { code: "APPROVAL_REQUIRED", message: "An approved access request is required before this record can be opened." };
  return { code: "VERIFICATION_REQUIRED", message: "Fresh device verification is required to open this record." };
}

// GET /api/records/:id — direct read for public/normal records (no step-up tier).
router.get("/:id", async (req, res) => {
  const id = parseId(req.params.id);
  const outcome = await withUserTransaction(req.user, async (client) => {
    const status = await loadStatus(client, req.user, id);
    if (!status) {
      await logEvent(client, req.user, {
        action: "record_read", record_id: id, access_decision: "denied", rejection_reason: "Record not found or outside the user's scope.",
      });
      return { error: notFound(NOT_AVAILABLE) };
    }
    if (status.access.state !== "open") {
      const denial = deniedFor(status);
      await logEvent(client, req.user, {
        action: "record_read", record_id: id, access_decision: "denied", rejection_reason: denial.message,
      });
      return { error: forbidden(denial.message, denial.code) };
    }
    const { rows } = await client.query(
      "SELECT id, record_name, category, sensitivity_level, record_data, customer_id, created_at, updated_at FROM records WHERE id = $1",
      [id],
    );
    await logEvent(client, req.user, {
      action: "record_read",
      record_id: id,
      access_decision: rows[0] ? "granted" : "denied",
      rejection_reason: rows[0] ? null : "Access denied by database policy.",
    });
    return rows[0] ? { record: rows[0] } : { error: forbidden("Access denied by database policy.", "POLICY_DENIED") };
  });
  if (outcome.error) throw outcome.error;
  res.json({ record: outcome.record, accessed_at: new Date().toISOString(), verified: false });
});

const AUTH_HEADER = "x-biometric-authorization";
const authorizationHash = (req) => {
  const raw = req.get(AUTH_HEADER) || "";
  return /^[A-Za-z0-9_-]{43}$/.test(raw) ? createHash("sha256").update(raw).digest("hex") : null;
};

/** A refused protected action. `verification` is the audit verification status, if known. */
class Denied extends Error {
  constructor(message, verification) {
    super(message);
    this.verification = verification;
  }
}

// Why the database refused an authorization (record_authorization_status) → audit status + message.
const REFUSED_AUTHORIZATION = {
  expired: ["expired", "Device verification expired. Verify again."],
  used: ["failed", "This device verification was already used. Verify again."],
  wrong_record: ["failed", "This device verification was issued for a different record. Verify again."],
};
const INVALID_AUTHORIZATION = ["failed", "Device verification is not valid. Verify again."];

/**
 * Consumes the caller's single-use authorization for `id` inside `client`'s transaction and
 * makes it visible to the RLS policy. Throws Denied if it is missing or refused; sets
 * `state.verified` once the authorization has been accepted.
 */
async function consumeAuthorization(client, id, hash, state) {
  if (!hash) throw new Denied("Fresh device verification is required.", "failed");
  const { rows } = await client.query("SELECT consume_record_authorization($1, $2) AS ok", [id, hash]);
  if (!rows[0].ok) {
    const { rows: why } = await client.query("SELECT record_authorization_status($1, $2) AS status", [id, hash]);
    const [verification, message] = REFUSED_AUTHORIZATION[why[0].status] || INVALID_AUTHORIZATION;
    throw new Denied(message, verification);
  }
  await client.query("SELECT set_config('app.authorization_hash', $1, true)", [hash]);
  state.verified = true;
}

/**
 * Audit verification status for a refused action: the refusal's own status if it has one,
 * otherwise 'verified' when the device check passed (the policy refused afterwards) and
 * 'failed' when no accepted verification was presented.
 */
const refusalStatus = (error, state) => error.verification ?? (state.verified ? "verified" : "failed");

// POST /api/records/:id/access — protected read after fresh WebAuthn verification.
router.post("/:id/access", async (req, res) => {
  const id = parseId(req.params.id);
  const hash = authorizationHash(req);
  const state = { verified: false };
  try {
    const record = await withUserTransaction(req.user, async (client) => {
      const exists = await client.query("SELECT 1 FROM record_catalog WHERE id = $1", [id]);
      if (!exists.rowCount) throw notFound(NOT_AVAILABLE);
      await consumeAuthorization(client, id, hash, state);
      const { rows } = await client.query(
        "SELECT id, record_name, category, sensitivity_level, record_data, customer_id, created_at, updated_at FROM records WHERE id = $1",
        [id],
      );
      // Roll back the consumed token (and single-use approval) if the policy still denies.
      if (!rows[0]) throw new Denied("Access denied by database policy.");
      await logEvent(client, req.user, {
        action: "sensitive_record_read", record_id: id, verification_status: "verified", access_decision: "granted",
      });
      return rows[0];
    });
    res.json({ record, accessed_at: new Date().toISOString(), verified: true });
  } catch (error) {
    if (!(error instanceof Denied) && error.status !== 404) throw error;
    await logEventSeparately(req.user, {
      action: "sensitive_record_read",
      record_id: id,
      verification_status: refusalStatus(error, state),
      access_decision: "denied",
      rejection_reason: error.message,
    });
    if (error instanceof Denied) throw forbidden(error.message, "VERIFICATION_REQUIRED");
    throw error;
  }
});

// ---------------- administration ----------------

function recordInput(body, { partial = false } = {}) {
  const input = {
    record_name: text(body.record_name, { label: "Record name", max: 200 }),
    category: text(body.category, { label: "Category", max: 80 }),
    sensitivity_level: oneOf(body.sensitivity_level, SENSITIVITY_LEVELS, "Classification"),
    customer_id: text(body.customer_id, {
      label: "Customer ID", max: 80, optional: true, pattern: /^[A-Za-z0-9._-]+$/,
      patternMessage: "Customer IDs use letters, numbers, dots, dashes or underscores.",
    }),
  };
  if (input.customer_id) input.customer_id = input.customer_id.toUpperCase();
  if (body.record_data !== undefined) {
    if (!body.record_data || typeof body.record_data !== "object" || Array.isArray(body.record_data))
      throw badRequest("Record data must be a JSON object.");
    if (JSON.stringify(body.record_data).length > 16_000) throw badRequest("Record data is too large.");
    input.record_data = body.record_data;
  } else if (!partial) {
    input.record_data = {};
  }
  return input;
}

router.post("/", requireAdmin, async (req, res) => {
  const input = recordInput(req.body || {});
  const id = await withUserTransaction(req.user, async (client) => {
    // No RETURNING: a protected row is not readable by its creator without verification.
    await client.query(
      "INSERT INTO records(record_name, category, sensitivity_level, record_data, customer_id) VALUES ($1, $2, $3, $4, $5)",
      [input.record_name, input.category, input.sensitivity_level, input.record_data, input.customer_id],
    );
    const { rows } = await client.query("SELECT currval(pg_get_serial_sequence('public.records', 'id'))::text AS id");
    return rows[0].id;
  });
  invalidateClassificationTotals();
  res.status(201).json({ record: { id, ...input, record_data: undefined } });
});

router.put("/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id);
  const input = recordInput(req.body || {}, { partial: true });
  const hash = authorizationHash(req);
  const state = { verified: false };
  try {
    await withUserTransaction(req.user, async (client) => {
      const { rows } = await client.query("SELECT sensitivity_level FROM record_catalog WHERE id = $1", [id]);
      if (!rows[0]) throw notFound("Record not found.");
      const wasProtected = isProtected(rows[0].sensitivity_level);
      if (hash) await consumeAuthorization(client, id, hash, state);
      if (input.record_data !== undefined) {
        if (wasProtected && !hash) throw new Denied("Editing protected record data requires fresh device verification.");
        const updated = await client.query("UPDATE records SET record_data = $1 WHERE id = $2", [input.record_data, id]);
        if (!updated.rowCount) throw new Denied("Access denied by database policy.");
      }
      try {
        await client.query("SELECT admin_update_record_metadata($1, $2, $3, $4, $5)", [
          id, input.record_name, input.category, input.customer_id, input.sensitivity_level,
        ]);
      } catch (error) {
        // BL403: lowering a protected classification without a fresh authorization.
        if (error.code === "BL403") throw new Denied(error.message);
        throw error;
      }
    });
  } catch (error) {
    if (!(error instanceof Denied)) throw error;
    await logEventSeparately(req.user, {
      action: "record_update", record_id: id, verification_status: refusalStatus(error, state),
      access_decision: "denied", rejection_reason: error.message,
    });
    throw forbidden(error.message, "VERIFICATION_REQUIRED");
  }
  invalidateClassificationTotals();
  res.json({ record: { id, ...input, record_data: undefined } });
});

router.delete("/:id", requireAdmin, async (req, res) => {
  const id = parseId(req.params.id);
  const hash = authorizationHash(req);
  const state = { verified: false };
  try {
    await withUserTransaction(req.user, async (client) => {
      const { rows } = await client.query("SELECT sensitivity_level FROM record_catalog WHERE id = $1", [id]);
      if (!rows[0]) throw notFound("Record not found.");
      if (isProtected(rows[0].sensitivity_level)) {
        if (!hash) throw new Denied("Deleting a protected record requires fresh device verification.");
        await consumeAuthorization(client, id, hash, state);
      }
      const deleted = await client.query("DELETE FROM records WHERE id = $1", [id]);
      if (!deleted.rowCount) throw new Denied("Access denied by database policy.");
    });
  } catch (error) {
    if (!(error instanceof Denied)) throw error;
    await logEventSeparately(req.user, {
      action: "record_delete", record_id: id, verification_status: refusalStatus(error, state),
      access_decision: "denied", rejection_reason: error.message,
    });
    throw forbidden(error.message, "VERIFICATION_REQUIRED");
  }
  invalidateClassificationTotals();
  res.status(204).end();
});

export default router;
