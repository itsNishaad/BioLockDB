import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { config } from "../config.js";
import { withUserTransaction } from "../db.js";
import { logEvent, logEventSeparately } from "../lib/audit.js";
import { challenges } from "../lib/challenges.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { createLimiter } from "../lib/rateLimit.js";
import { isProtected, parseId, text } from "../lib/validate.js";
import { authenticate } from "../middleware.js";
import { requirePasswordReauth } from "./auth.js";

const router = Router();
router.use(authenticate);

const { rpID, rpName, origin } = config.webauthn;
const verifyLimiter = createLimiter({ limit: 20, windowMs: 5 * 60_000 });
const CREDENTIAL_COLUMNS =
  "id, nickname, device_type, backed_up, transports, created_at, last_used_at";

// ---------------- authenticator management ----------------

router.get("/credentials", async (req, res) => {
  const { rows } = await withUserTransaction(req.user, (client) =>
    client.query(`SELECT ${CREDENTIAL_COLUMNS} FROM webauthn_credentials WHERE user_id = $1 ORDER BY created_at DESC`, [req.user.id]),
  );
  res.json({ credentials: rows });
});

// Enrollment requires the current password, so a stolen session alone cannot add a device.
router.post("/register/options", async (req, res) => {
  await requirePasswordReauth(req.user, req.body?.password, "register an authenticator");
  const { rows } = await withUserTransaction(req.user, (client) =>
    client.query("SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = $1", [req.user.id]),
  );
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: new TextEncoder().encode(String(req.user.id)),
    userName: req.user.username,
    userDisplayName: req.user.full_name,
    attestationType: "none",
    timeout: 120_000,
    excludeCredentials: rows.map((row) => ({ id: row.credential_id, transports: row.transports })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
  challenges.put(`reg:${req.user.id}`, options.challenge, 180);
  res.json(options);
});

router.post("/register/verify", async (req, res) => {
  const expectedChallenge = challenges.take(`reg:${req.user.id}`);
  if (!expectedChallenge) throw badRequest("Registration timed out. Start again.", "CHALLENGE_EXPIRED");
  const nickname = text(req.body?.nickname, { label: "Authenticator name", max: 60, optional: true });
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: req.body?.response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch {
    verification = null;
  }
  if (!verification?.verified || !verification.registrationInfo) {
    await logEventSeparately(req.user, {
      action: "authenticator_registration_failed", verification_status: "failed", access_decision: "denied",
      rejection_reason: "The authenticator response could not be verified.",
    });
    throw badRequest("This authenticator could not be verified. Try again.", "REGISTRATION_FAILED");
  }
  const info = verification.registrationInfo;
  const credential = info.credential;
  const transports = Array.isArray(req.body?.response?.response?.transports)
    ? req.body.response.response.transports.filter((t) => typeof t === "string").slice(0, 6)
    : [];
  try {
    const saved = await withUserTransaction(req.user, async (client) => {
      const count = await client.query("SELECT count(*)::int AS n FROM webauthn_credentials WHERE user_id = $1", [req.user.id]);
      const { rows } = await client.query(
        `INSERT INTO webauthn_credentials(user_id, credential_id, public_key, counter, transports, nickname, device_type, backed_up)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${CREDENTIAL_COLUMNS}`,
        [
          req.user.id,
          credential.id,
          Buffer.from(credential.publicKey),
          credential.counter,
          transports,
          nickname || `Authenticator ${count.rows[0].n + 1}`,
          info.credentialDeviceType || null,
          typeof info.credentialBackedUp === "boolean" ? info.credentialBackedUp : null,
        ],
      );
      return rows[0];
    });
    res.status(201).json({ credential: saved });
  } catch (error) {
    if (error.code === "23505") throw conflict("This authenticator is already registered.");
    throw error;
  }
});

router.patch("/credentials/:id", async (req, res) => {
  const id = parseId(req.params.id, "Authenticator");
  const nickname = text(req.body?.nickname, { label: "Authenticator name", max: 60 });
  const { rows } = await withUserTransaction(req.user, (client) =>
    client.query(
      `UPDATE webauthn_credentials SET nickname = $1 WHERE id = $2 AND user_id = $3 RETURNING ${CREDENTIAL_COLUMNS}`,
      [nickname, id, req.user.id],
    ),
  );
  if (!rows[0]) throw notFound("Authenticator not found.");
  res.json({ credential: rows[0] });
});

// Removal also requires the password. Outstanding authorizations issued through this
// authenticator are deleted by the database (ON DELETE CASCADE).
router.delete("/credentials/:id", async (req, res) => {
  const id = parseId(req.params.id, "Authenticator");
  await requirePasswordReauth(req.user, req.body?.password, "remove an authenticator");
  const result = await withUserTransaction(req.user, (client) =>
    client.query("DELETE FROM webauthn_credentials WHERE id = $1 AND user_id = $2", [id, req.user.id]),
  );
  if (!result.rowCount) throw notFound("Authenticator not found.");
  res.status(204).end();
});

// ---------------- step-up verification for a protected record ----------------

async function eligibility(client, user, recordId) {
  const { rows } = await client.query(
    `SELECT r.sensitivity_level,
            CASE WHEN $2 THEN true ELSE app_has_valid_approval(r.id, r.sensitivity_level) END AS approved
     FROM record_catalog r WHERE r.id = $1`,
    [recordId, user.role === "admin"],
  );
  const record = rows[0];
  if (!record) throw notFound("Record not found or not available to your account.");
  if (!isProtected(record.sensitivity_level))
    throw conflict("This record does not require device verification.", "VERIFICATION_NOT_REQUIRED");
  if (!record.approved)
    throw forbidden("An approved, unexpired access request is required before device verification.", "APPROVAL_REQUIRED");
}

router.post("/authenticate/options", async (req, res) => {
  const recordId = parseId(req.body?.record_id);
  const credentials = await withUserTransaction(req.user, async (client) => {
    await eligibility(client, req.user, recordId);
    const { rows } = await client.query(
      "SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = $1",
      [req.user.id],
    );
    return rows;
  });
  if (!credentials.length)
    throw conflict("Register an authenticator in Security settings before opening protected records.", "NO_AUTHENTICATOR");
  // allowCredentials binds the ceremony to this user's registered authenticators; a
  // cross-device (QR/hybrid) prompt can only be completed by one of those credentials.
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    timeout: 90_000,
    allowCredentials: credentials.map((c) => ({ id: c.credential_id, transports: c.transports })),
  });
  challenges.put(`auth:${req.user.id}:${recordId}`, options.challenge, 120);
  res.json(options);
});

router.post("/authenticate/verify", async (req, res) => {
  const recordId = parseId(req.body?.record_id);
  const limitKey = `verify:${req.user.id}`;
  if (verifyLimiter.blockedFor(limitKey))
    throw forbidden("Too many verification attempts. Wait a few minutes and try again.", "RATE_LIMITED");
  verifyLimiter.hit(limitKey);

  const fail = async (reason, status = "failed") => {
    await logEventSeparately(req.user, {
      action: "webauthn_authentication", record_id: recordId, verification_status: status,
      access_decision: "denied", rejection_reason: reason,
    });
  };
  const { challenge: expectedChallenge, reason } = challenges.claim(`auth:${req.user.id}:${recordId}`);
  if (!expectedChallenge) {
    if (reason === "expired") await fail("Verification challenge expired.", "expired");
    else await fail("No active verification challenge (never issued or already used).");
    throw badRequest("Verification timed out. Start again.", "CHALLENGE_EXPIRED");
  }
  const response = req.body?.response;
  const credentialId = typeof response?.id === "string" ? response.id : "";
  const { rows } = await withUserTransaction(req.user, (client) =>
    client.query(
      "SELECT id, credential_id, public_key, counter, transports FROM webauthn_credentials WHERE user_id = $1 AND credential_id = $2",
      [req.user.id, credentialId],
    ),
  );
  const credential = rows[0];
  if (!credential) {
    await fail("Authenticator is not registered to this account.");
    throw forbidden("This authenticator is not registered to your account.", "UNKNOWN_AUTHENTICATOR");
  }
  let verification = null;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: credential.credential_id,
        publicKey: credential.public_key,
        counter: Number(credential.counter),
        transports: credential.transports,
      },
    });
  } catch {
    verification = null;
  }
  if (!verification?.verified) {
    await fail("Authenticator response could not be verified.");
    throw forbidden("Device verification failed. Try again.", "VERIFICATION_FAILED");
  }

  const authorization = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(authorization).digest("hex");
  const expiresAt = await withUserTransaction(req.user, async (client) => {
    await client.query(
      "UPDATE webauthn_credentials SET counter = $1, last_used_at = now() WHERE id = $2 AND user_id = $3",
      [verification.authenticationInfo.newCounter, credential.id, req.user.id],
    );
    // The database re-checks approval, scope and credential ownership before issuing.
    const issued = await client.query("SELECT issue_record_authorization($1, $2, $3, $4) AS expires_at", [
      recordId, credential.id, hash, config.authorizationTtlSeconds,
    ]);
    await logEvent(client, req.user, {
      action: "webauthn_authentication", record_id: recordId, verification_status: "verified", access_decision: "granted",
    });
    return issued.rows[0].expires_at;
  });
  verifyLimiter.reset(limitKey);
  res.json({ verified: true, authorization, expires_at: expiresAt });
});

export default router;
