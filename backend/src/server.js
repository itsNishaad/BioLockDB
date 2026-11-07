import "dotenv/config";
import express from "express";
import cors from "cors";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { randomBytes, createHash } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { pool, withUserTransaction } from "./db.js";
import { authenticate, requireAdmin } from "./middleware.js";

const app = express();
app.use(
  cors({ origin: process.env.FRONTEND_ORIGIN || "http://localhost:5173" }),
);
app.use(express.json({ limit: "32kb" }));
const challengeStore = new Map();
const rpName = process.env.WEBAUTHN_RP_NAME || "BioLockDB";
const rpID = process.env.WEBAUTHN_RP_ID || "localhost";
const origin = process.env.WEBAUTHN_ORIGIN || "http://localhost:5173";
const tokenFor = (user) =>
  jwt.sign(
    { id: user.id, role: user.role, username: user.username },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "2h", issuer: "biolockdb" },
  );
const clean = ({ id, full_name, username, email, role, account_status }) => ({
  id,
  full_name,
  username,
  email,
  role,
  account_status,
});
const asyncRoute = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
const addAccessLog = (user, event) => {
  const insert = (client, userId) =>
    client.query(
      "INSERT INTO access_logs(user_id,record_id,action,verification_status,access_decision,rejection_reason) VALUES($1,$2,$3,$4,$5,$6)",
      [
        userId,
        event.record_id || null,
        event.action,
        event.verification_status,
        event.access_decision,
        event.rejection_reason || null,
      ],
    );
  return user
    ? withUserTransaction(user, (client) => insert(client, user.id))
    : insert(pool, null);
};

app.get(
  "/api/health",
  async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({
        status: "ok",
        service: "BioLockDB API",
        database: "connected",
      });
    } catch {
      res.status(503).json({
        status: "error",
        service: "BioLockDB API",
        database: "unavailable",
      });
    }
  },
);
app.post(
  "/api/auth/register",
  asyncRoute(async (req, res) => {
    const { full_name, username, email, password } = req.body || {};
    if (
      ![full_name, username, email, password].every(
        (v) => typeof v === "string" && v.trim(),
      ) ||
      password.length < 10
    )
      return res.status(400).json({
        error:
          "Provide name, username, email and a password of at least 10 characters.",
      });
    const hash = await bcrypt.hash(password, 12);
    try {
      const { rows } = await pool.query(
        "SELECT * FROM register_app_user($1,$2,$3,$4)",
        [full_name.trim(), username.trim(), email.trim().toLowerCase(), hash],
      );
      res.status(201).json({ user: clean(rows[0]) });
    } catch (e) {
      if (e.code === "23505")
        return res
          .status(409)
          .json({ error: "Username or email is already registered." });
      throw e;
    }
  }),
);
app.post(
  "/api/auth/login",
  asyncRoute(async (req, res) => {
    const identity = String(req.body?.identity || "").trim();
    const { rows } = await pool.query("SELECT * FROM lookup_app_user($1)", [
      identity,
    ]);
    const user = rows[0];
    const passwordMatches =
      user &&
      (await bcrypt.compare(
        String(req.body?.password || ""),
        user.password_hash,
      ));
    if (!user || user.account_status !== "active" || !passwordMatches) {
      await addAccessLog(user, {
        action: "login_failed",
        verification_status: "failed",
        access_decision: "denied",
        rejection_reason: "Invalid credentials or inactive account.",
      }).catch(() => {});
      return res
        .status(401)
        .json({ error: "Invalid credentials or inactive account." });
    }
    await addAccessLog(user, {
      action: "login",
      verification_status: "not_required",
      access_decision: "granted",
    });
    res.json({ token: tokenFor(user), user: clean(user) });
  }),
);
app.get(
  "/api/auth/me",
  authenticate,
  asyncRoute(async (req, res) => {
    const result = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT id,full_name,username,email,role,account_status FROM users WHERE id=$1",
        [req.user.id],
      ),
    );
    const row = result.rows[0];
    if (!row || row.account_status !== "active")
      return res.status(401).json({ error: "Account is inactive." });
    res.json({ user: clean(row) });
  }),
);

app.get(
  "/api/records",
  authenticate,
  asyncRoute(async (req, res) => {
    const identity = req.user.role === "admin";
    const search = String(req.query.q || "").trim();
    const sensitivity = [
      "public",
      "normal",
      "sensitive",
      "highly_sensitive",
    ].includes(req.query.sensitivity)
      ? req.query.sensitivity
      : "";
    const bankingOnly = req.query.domain === "banking";
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const result = await withUserTransaction(req.user, async (c) => {
      const filters = [identity, req.user.id, search, sensitivity, bankingOnly];
      const [records, count] = await Promise.all([
        c.query(
          "SELECT r.id,r.record_name,r.category,r.sensitivity_level,r.created_at,(SELECT ar.request_status FROM access_requests ar WHERE ar.record_id=r.id AND ar.user_id=$2 ORDER BY ar.created_at DESC,ar.id DESC LIMIT 1) AS request_status FROM record_catalog r WHERE ($1::boolean OR EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.customer_id=r.customer_id AND ca.user_id=$2)) AND ($3='' OR r.record_name ILIKE '%'||$3||'%' OR r.category ILIKE '%'||$3||'%' OR r.customer_id ILIKE '%'||$3||'%') AND ($4='' OR r.sensitivity_level=$4) AND (NOT $5::boolean OR r.customer_id IS NOT NULL) ORDER BY r.created_at DESC,r.id DESC LIMIT $6 OFFSET $7",
          [...filters, limit, offset],
        ),
        c.query(
          "SELECT count(*)::int AS total,count(*) FILTER (WHERE r.sensitivity_level IN ('sensitive','highly_sensitive'))::int AS sensitive FROM record_catalog r WHERE ($1::boolean OR EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.customer_id=r.customer_id AND ca.user_id=$2)) AND ($3='' OR r.record_name ILIKE '%'||$3||'%' OR r.category ILIKE '%'||$3||'%' OR r.customer_id ILIKE '%'||$3||'%') AND ($4='' OR r.sensitivity_level=$4) AND (NOT $5::boolean OR r.customer_id IS NOT NULL)",
          filters,
        ),
      ]);
      return {
        records: records.rows,
        total: count.rows[0].total,
        sensitive: count.rows[0].sensitive,
      };
    });
    res.json(result);
  }),
);
app.get(
  "/api/records/:id",
  authenticate,
  asyncRoute(async (req, res) => {
    const result = await withUserTransaction(req.user, async (c) => {
      const metadata = await c.query(
        "SELECT r.id,(SELECT ar.request_status FROM access_requests ar WHERE ar.record_id=r.id AND ar.user_id=$2 ORDER BY ar.created_at DESC,ar.id DESC LIMIT 1) AS request_status FROM record_catalog r WHERE r.id=$1 AND EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.customer_id=r.customer_id AND ca.user_id=$2)",
        [req.params.id, req.user.id],
      );
      if (
        req.user.role !== "admin" &&
        metadata.rows[0] &&
        metadata.rows[0].request_status !== "approved"
      ) {
        const message =
          metadata.rows[0].request_status === "pending"
            ? "Your access request is waiting for administrator approval."
            : metadata.rows[0].request_status === "rejected"
              ? "Your access request was rejected. Submit a new request to ask again."
              : "Submit an access request and wait for administrator approval before opening this transaction.";
        throw Object.assign(
          new Error(message),
          { status: 403 },
        );
      }
      const record = await c.query(
        "SELECT id,record_name,category,sensitivity_level,record_data,created_at,updated_at FROM records WHERE id=$1",
        [req.params.id],
      );
      if (metadata.rowCount) {
        await c.query(
          "INSERT INTO access_logs(user_id,record_id,action,verification_status,access_decision,rejection_reason) VALUES($1,$2,'record_read','not_required',$3,$4)",
          [
            req.user.id,
            req.params.id,
            record.rowCount ? "granted" : "denied",
            record.rowCount ? null : "Access denied by record policy.",
          ],
        );
      }
      return record;
    });
    if (!result.rows[0])
      return res
        .status(404)
        .json({ error: "Record not found or access denied." });
    res.json({ record: result.rows[0] });
  }),
);
app.post(
  "/api/records/:id/access",
  authenticate,
  asyncRoute(async (req, res) => {
    const raw = req.get("x-biometric-authorization");
    const hash = raw ? createHash("sha256").update(raw).digest("hex") : "";
    try {
      const record = await withUserTransaction(req.user, async (c) => {
        await c.query("SELECT set_config('app.authorization_hash',$1,true)", [
          hash,
        ]);
        const consumed = await c.query(
          "UPDATE biometric_tokens SET used_at=transaction_timestamp() WHERE user_id=$1 AND record_id=$2 AND token_hash=$3 AND used_at IS NULL AND expires_at>transaction_timestamp() RETURNING id",
          [req.user.id, req.params.id, hash],
        );
        if (!consumed.rowCount)
          throw Object.assign(
            new Error("Fresh device verification is required or has expired."),
            { status: 403 },
          );
        const result = await c.query(
          "SELECT id,record_name,category,sensitivity_level,record_data,created_at FROM records WHERE id=$1",
          [req.params.id],
        );
        if (!result.rows[0])
          throw Object.assign(new Error("Record not found or access denied."), {
            status: 404,
          });
        await c.query(
          "INSERT INTO access_logs(user_id,record_id,action,verification_status,access_decision) VALUES($1,$2,'sensitive_record_read','verified','granted')",
          [req.user.id, req.params.id],
        );
        return result.rows[0];
      });
      res.json({ record, accessed_at: new Date().toISOString() });
    } catch (error) {
      await withUserTransaction(req.user, async (c) =>
        c.query(
          "INSERT INTO access_logs(user_id,record_id,action,verification_status,access_decision,rejection_reason) VALUES($1,$2,'sensitive_record_read',$3,'denied',$4)",
          [
            req.user.id,
            req.params.id,
            hash ? "failed" : "not_required",
            error.message,
          ],
        ),
      ).catch(() => {});
      throw error;
    }
  }),
);
app.post(
  "/api/records",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { record_name, category, sensitivity_level, record_data } =
      req.body || {};
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "INSERT INTO records(record_name,category,sensitivity_level,record_data) VALUES($1,$2,$3,$4) RETURNING id,record_name,category,sensitivity_level",
        [record_name, category, sensitivity_level, record_data || {}],
      ),
    );
    res.status(201).json({ record: rows[0] });
  }),
);
app.put(
  "/api/records/:id",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { record_name, category, sensitivity_level, record_data } =
      req.body || {};
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "UPDATE records SET record_name=$1,category=$2,sensitivity_level=$3,record_data=$4,updated_at=now() WHERE id=$5 RETURNING id,record_name,category,sensitivity_level",
        [record_name, category, sensitivity_level, record_data, req.params.id],
      ),
    );
    if (!rows[0]) return res.status(404).json({ error: "Record not found." });
    res.json({ record: rows[0] });
  }),
);
app.delete(
  "/api/records/:id",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const r = await withUserTransaction(req.user, (c) =>
      c.query("DELETE FROM records WHERE id=$1", [req.params.id]),
    );
    if (!r.rowCount)
      return res.status(404).json({ error: "Record not found." });
    res.status(204).end();
  }),
);

app.post(
  "/api/access/request",
  authenticate,
  asyncRoute(async (req, res) => {
    const { record_id, request_reason } = req.body || {};
    if (!request_reason?.trim())
      return res.status(400).json({ error: "A reason is required." });
    const result = await withUserTransaction(req.user, async (c) => {
      const previous = await c.query(
        "SELECT request_status FROM access_requests WHERE user_id=$1 AND record_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1",
        [req.user.id, record_id],
      );
      if (["pending", "approved"].includes(previous.rows[0]?.request_status))
        return { existingStatus: previous.rows[0].request_status };
      const inserted = await c.query(
        "INSERT INTO access_requests(user_id,record_id,request_reason) SELECT $1,r.id,$3 FROM record_catalog r WHERE r.id=$2 AND r.sensitivity_level IN ('sensitive','highly_sensitive') AND EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.customer_id=r.customer_id AND ca.user_id=$1) RETURNING id,user_id,record_id,request_reason,request_status,created_at",
        [req.user.id, record_id, request_reason.trim()],
      );
      return { request: inserted.rows[0] };
    });
    if (result.existingStatus)
      return res.status(409).json({
        error:
          result.existingStatus === "pending"
            ? "Your request is already pending administrator review."
            : "This transaction already has an approved request.",
      });
    if (!result.request)
      return res.status(404).json({ error: "Sensitive record not found." });
    res.status(201).json({ request: result.request });
  }),
);
app.get(
  "/api/access/history",
  authenticate,
  asyncRoute(async (req, res) => {
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT id,record_id,action,verification_status,access_decision,rejection_reason,created_at FROM access_logs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",
        [req.user.id],
      ),
    );
    res.json({ logs: rows });
  }),
);
app.get(
  "/api/access/requests",
  authenticate,
  asyncRoute(async (req, res) => {
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT ar.id,ar.user_id,u.username,ar.record_id,r.record_name,ar.request_reason,ar.request_status,ar.created_at FROM access_requests ar JOIN record_catalog r ON r.id=ar.record_id JOIN users u ON u.id=ar.user_id WHERE ($1::boolean OR ar.user_id=$2) ORDER BY ar.created_at DESC",
        [req.user.role === "admin", req.user.id],
      ),
    );
    res.json({ requests: rows });
  }),
);
app.patch(
  "/api/access/requests/:id",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const status = req.body?.request_status;
    if (!["approved", "rejected"].includes(status))
      return res
        .status(400)
        .json({ error: "Status must be approved or rejected." });
    const { rows } = await withUserTransaction(req.user, async (c) => {
      const result = await c.query(
        "UPDATE access_requests SET request_status=$1 WHERE id=$2 AND request_status='pending' RETURNING id,user_id,record_id,request_status",
        [status, req.params.id],
      );
      if (result.rows[0]) {
        await c.query(
          "INSERT INTO access_logs(user_id,record_id,action,verification_status,access_decision,rejection_reason) VALUES($1,$2,$3,'not_required',$4,$5)",
          [
            req.user.id,
            result.rows[0].record_id,
            `access_request_${status}`,
            status === "approved" ? "granted" : "denied",
            status === "rejected"
              ? "Access request rejected by administrator."
              : null,
          ],
        );
      }
      return result;
    });
    if (!rows[0])
      return res.status(404).json({ error: "Pending request not found." });
    res.json({ request: rows[0] });
  }),
);

app.post(
  "/api/webauthn/register/options",
  authenticate,
  asyncRoute(async (req, res) => {
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT credential_id FROM webauthn_credentials WHERE user_id=$1",
        [req.user.id],
      ),
    );
    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userID: new TextEncoder().encode(String(req.user.id)),
      userName: req.user.username,
      userDisplayName: req.user.username,
      attestationType: "none",
      excludeCredentials: rows.map((x) => ({
        id: x.credential_id,
        transports: ["internal", "usb", "nfc", "ble"],
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
    });
    challengeStore.set(`reg:${req.user.id}`, {
      challenge: options.challenge,
      expires: Date.now() + 300000,
    });
    res.json(options);
  }),
);
app.get(
  "/api/webauthn/credentials",
  authenticate,
  asyncRoute(async (req, res) => {
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT id,created_at,transports FROM webauthn_credentials WHERE user_id=$1 ORDER BY created_at DESC",
        [req.user.id],
      ),
    );
    res.json({ credentials: rows });
  }),
);
app.delete(
  "/api/webauthn/credentials/:id",
  authenticate,
  asyncRoute(async (req, res) => {
    const result = await withUserTransaction(req.user, (c) =>
      c.query("DELETE FROM webauthn_credentials WHERE id=$1 AND user_id=$2", [
        req.params.id,
        req.user.id,
      ]),
    );
    if (!result.rowCount)
      return res.status(404).json({ error: "Authenticator not found." });
    res.status(204).end();
  }),
);
app.post(
  "/api/webauthn/register/verify",
  authenticate,
  asyncRoute(async (req, res) => {
    const saved = challengeStore.get(`reg:${req.user.id}`);
    if (!saved || saved.expires < Date.now())
      return res.status(400).json({ error: "Registration challenge expired." });
    const verification = await verifyRegistrationResponse({
      response: req.body,
      expectedChallenge: saved.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!verification.verified || !verification.registrationInfo)
      return res
        .status(400)
        .json({ error: "Authenticator registration could not be verified." });
    const info = verification.registrationInfo;
    const c = info.credential || info;
    const transports = req.body?.response?.transports || [];
    await withUserTransaction(req.user, (client) =>
      client.query(
        "INSERT INTO webauthn_credentials(user_id,credential_id,public_key,counter,transports) VALUES($1,$2,$3,$4,$5)",
        [
          req.user.id,
          typeof c.id === "string"
            ? c.id
            : Buffer.from(c.id).toString("base64url"),
          Buffer.from(c.publicKey),
          c.counter,
          transports,
        ],
      ),
    );
    challengeStore.delete(`reg:${req.user.id}`);
    res.json({ verified: true });
  }),
);
app.post(
  "/api/webauthn/authenticate/options",
  authenticate,
  asyncRoute(async (req, res) => {
    const recordId = String(req.body?.record_id || "");
    const result = await withUserTransaction(req.user, async (c) => {
      const rec = await c.query(
        "SELECT r.id,(SELECT ar.request_status FROM access_requests ar WHERE ar.record_id=r.id AND ar.user_id=$2 ORDER BY ar.created_at DESC,ar.id DESC LIMIT 1) AS request_status FROM record_catalog r WHERE r.id=$1 AND r.sensitivity_level IN ('sensitive','highly_sensitive') AND EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.customer_id=r.customer_id AND ca.user_id=$2)",
        [recordId, req.user.id],
      );
      const creds = await c.query(
        "SELECT credential_id,transports FROM webauthn_credentials WHERE user_id=$1",
        [req.user.id],
      );
      return { record: rec.rows[0], creds: creds.rows };
    });
    if (!result.record)
      return res.status(404).json({ error: "Sensitive record not found." });
    if (req.user.role !== "admin" && result.record.request_status !== "approved")
      return res.status(403).json({
        error: "Administrator approval is required before device verification.",
      });
    const creds = result.creds;
    if (!creds.length)
      return res.status(409).json({
        error: "Register an authenticator before requesting sensitive access.",
      });
    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials: creds.map((c) => ({
        id: c.credential_id,
        transports: c.transports,
      })),
      userVerification: "required",
    });
    challengeStore.set(`auth:${req.user.id}:${recordId}`, {
      challenge: options.challenge,
      expires: Date.now() + 300000,
    });
    res.json(options);
  }),
);
app.post(
  "/api/webauthn/authenticate/verify",
  authenticate,
  asyncRoute(async (req, res) => {
    const recordId = String(req.body?.record_id || "");
    const challengeKey = `auth:${req.user.id}:${recordId}`;
    const saved = challengeStore.get(challengeKey);
    if (!saved || saved.expires < Date.now()) {
      challengeStore.delete(challengeKey);
      return res
        .status(400)
        .json({ error: "Authentication challenge expired." });
    }
    const cid = String(req.body?.id || "");
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT id,user_id,credential_id,public_key,counter,transports FROM webauthn_credentials WHERE user_id=$1 AND credential_id=$2",
        [req.user.id, cid],
      ),
    );
    const cred = rows[0];
    if (!cred) {
      challengeStore.delete(`auth:${req.user.id}:${recordId}`);
      return res
        .status(400)
        .json({ error: "Authenticator not registered to this account." });
    }
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: req.body,
        expectedChallenge: saved.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: cred.credential_id,
          publicKey: cred.public_key,
          counter: Number(cred.counter),
          transports: cred.transports,
        },
      });
    } catch {
      challengeStore.delete(`auth:${req.user.id}:${recordId}`);
      await addAccessLog(req.user, {
        action: "webauthn_authentication",
        verification_status: "failed",
        access_decision: "denied",
        record_id: recordId,
        rejection_reason: "Authenticator response could not be verified.",
      });
      return res.status(403).json({ error: "Device verification failed." });
    }
    if (!verification.verified) {
      challengeStore.delete(`auth:${req.user.id}:${recordId}`);
      await addAccessLog(req.user, {
        action: "webauthn_authentication",
        verification_status: "failed",
        access_decision: "denied",
        record_id: recordId,
        rejection_reason: "Authenticator verification failed.",
      });
      return res.status(403).json({ error: "Device verification failed." });
    }
    const authInfo = verification.authenticationInfo;
    const raw = randomBytes(32).toString("base64url");
    const hash = createHash("sha256").update(raw).digest("hex");
    await withUserTransaction(req.user, async (c) => {
      await c.query("UPDATE webauthn_credentials SET counter=$1 WHERE id=$2", [
        authInfo.newCounter,
        cred.id,
      ]);
      await c.query(
        "INSERT INTO biometric_tokens(user_id,record_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '60 seconds')",
        [req.user.id, recordId, hash],
      );
    });
    challengeStore.delete(`auth:${req.user.id}:${recordId}`);
    res.json({ verified: true, authorization: raw, expires_in: 60 });
  }),
);

app.get(
  "/api/users",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT id,full_name,username,email,role,account_status,created_at FROM users ORDER BY id",
      ),
    );
    res.json({ users: rows });
  }),
);
app.get(
  "/api/users/:id",
  authenticate,
  asyncRoute(async (req, res) => {
    if (req.user.role !== "admin" && String(req.user.id) !== req.params.id)
      return res.status(403).json({ error: "Access denied." });
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT id,full_name,username,email,role,account_status,created_at FROM users WHERE id=$1",
        [req.params.id],
      ),
    );
    if (!rows[0]) return res.status(404).json({ error: "User not found." });
    res.json({ user: rows[0] });
  }),
);
app.patch(
  "/api/users/:id/profile",
  authenticate,
  asyncRoute(async (req, res) => {
    if (String(req.user.id) !== req.params.id)
      return res
        .status(403)
        .json({ error: "You may only update your profile." });
    const fullName = String(req.body?.full_name || "").trim();
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();
    if (!fullName || !email.includes("@"))
      return res.status(400).json({ error: "Enter a name and valid email." });
    try {
      const { rows } = await withUserTransaction(req.user, (c) =>
        c.query(
          "UPDATE users SET full_name=$1,email=$2 WHERE id=$3 RETURNING id,full_name,username,email,role,account_status",
          [fullName, email, req.user.id],
        ),
      );
      res.json({ user: rows[0] });
    } catch (error) {
      if (error.code === "23505")
        return res.status(409).json({ error: "That email is already in use." });
      throw error;
    }
  }),
);
app.put(
  "/api/users/:id",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { full_name, role } = req.body || {};
    if (!["user", "admin"].includes(role))
      return res.status(400).json({ error: "Invalid role." });
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "UPDATE users SET full_name=$1,role=$2 WHERE id=$3 RETURNING id,full_name,username,email,role,account_status",
        [full_name, role, req.params.id],
      ),
    );
    if (!rows[0]) return res.status(404).json({ error: "User not found." });
    res.json({ user: rows[0] });
  }),
);
app.patch(
  "/api/users/:id/status",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const status = req.body?.account_status;
    if (!["active", "disabled"].includes(status))
      return res.status(400).json({ error: "Invalid account status." });
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "UPDATE users SET account_status=$1 WHERE id=$2 RETURNING id,account_status",
        [status, req.params.id],
      ),
    );
    if (!rows[0]) return res.status(404).json({ error: "User not found." });
    res.json({ user: rows[0] });
  }),
);
app.get(
  "/api/admin/customer-accounts",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const query = String(req.query.q || "").trim();
    if (query.length < 3)
      return res.json({
        customers: [],
        message: "Enter at least 3 characters to search customer IDs.",
      });
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT r.customer_id,count(*)::int AS transaction_count,ca.user_id,u.username FROM records r LEFT JOIN customer_accounts ca ON ca.customer_id=r.customer_id LEFT JOIN users u ON u.id=ca.user_id WHERE r.customer_id ILIKE $1 GROUP BY r.customer_id,ca.user_id,u.username ORDER BY r.customer_id LIMIT 50",
        [`%${query}%`],
      ),
    );
    res.json({ customers: rows });
  }),
);
app.patch(
  "/api/admin/customer-accounts/:customerId",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const customerId = String(req.params.customerId || "").trim();
    const userId = req.body?.user_id;
    if (!customerId)
      return res.status(400).json({ error: "A customer ID is required." });
    if (userId !== null && userId !== "" && !/^\d+$/.test(String(userId)))
      return res.status(400).json({ error: "Select a valid user account." });
    const result = await withUserTransaction(req.user, async (c) => {
      const exists = await c.query(
        "SELECT 1 FROM records WHERE customer_id=$1 LIMIT 1",
        [customerId],
      );
      if (!exists.rowCount) return { missingCustomer: true };
      if (userId === null || userId === "") {
        await c.query("DELETE FROM customer_accounts WHERE customer_id=$1", [
          customerId,
        ]);
        return { customer_id: customerId, user_id: null };
      }
      const { rows } = await c.query(
        "INSERT INTO customer_accounts(customer_id,user_id) SELECT $1,id FROM users WHERE id=$2 ON CONFLICT(customer_id) DO UPDATE SET user_id=EXCLUDED.user_id,assigned_at=now() RETURNING customer_id,user_id",
        [customerId, userId],
      );
      return rows[0] || { missingUser: true };
    });
    if (result.missingCustomer)
      return res
        .status(404)
        .json({ error: "Customer ID was not found in imported transactions." });
    if (result.missingUser)
      return res.status(404).json({ error: "User not found." });
    res.json({ assignment: result });
  }),
);
app.get(
  "/api/audit/logs",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT al.id AS log_id,al.user_id,u.username,al.record_id,al.action,al.verification_status,al.access_decision,al.created_at,al.rejection_reason FROM access_logs al LEFT JOIN users u ON u.id=al.user_id ORDER BY al.created_at DESC LIMIT 500",
      ),
    );
    res.json({ logs: rows });
  }),
);
app.get(
  "/api/audit/statistics",
  authenticate,
  requireAdmin,
  asyncRoute(async (req, res) => {
    const { rows } = await withUserTransaction(req.user, (c) =>
      c.query(
        "SELECT (SELECT count(*) FROM users)::int users,(SELECT count(*) FROM records WHERE customer_id IS NOT NULL)::int records,(SELECT count(*) FROM records WHERE customer_id IS NOT NULL AND sensitivity_level IN ('sensitive','highly_sensitive'))::int sensitive,(SELECT count(*) FROM access_logs WHERE access_decision='granted')::int granted,(SELECT count(*) FROM access_logs WHERE access_decision='denied')::int denied,(SELECT count(*) FROM access_logs WHERE action='webauthn_authentication' AND verification_status='failed')::int failed_webauthn",
      ),
    );
    res.json(rows[0]);
  }),
);

app.use((err, _req, res, _next) => {
  console.error(err);
  if (err.code === "23503")
    return res
      .status(400)
      .json({ error: "The referenced record or user does not exist." });
  res.status(err.status || 500).json({
    error:
      process.env.NODE_ENV === "production" &&
      (!err.status || err.status >= 500)
        ? "Unexpected server error."
        : err.message,
  });
});
const port = Number(process.env.PORT || 4000);
app.listen(port, () => console.log(`BioLockDB API listening on ${port}`));
