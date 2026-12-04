import { Router } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { pool, withUserTransaction } from "../db.js";
import { logEvent } from "../lib/audit.js";
import { HttpError, badRequest, conflict } from "../lib/errors.js";
import { createLimiter } from "../lib/rateLimit.js";
import { email, newPassword, text, username } from "../lib/validate.js";
import { authenticate, publicUser, signToken } from "../middleware.js";

const router = Router();

// Compared against when an account does not exist, so response time does not reveal it.
const TIMING_HASH = bcrypt.hashSync("biolockdb-timing-equalizer", 12);
const ipLimiter = createLimiter({ limit: 30, windowMs: 15 * 60_000 });
const identityLimiter = createLimiter({ limit: 8, windowMs: 15 * 60_000 });
const registerLimiter = createLimiter({ limit: 10, windowMs: 60 * 60_000 });

function throttle(seconds) {
  const error = new HttpError(
    429,
    `Too many attempts. Try again in ${Math.ceil(seconds / 60)} minute${seconds > 60 ? "s" : ""}.`,
    "RATE_LIMITED",
  );
  error.retryAfter = seconds;
  return error;
}

/**
 * Verifies a password for a known user. Used for sign-in and for re-authentication before
 * security-sensitive account changes (authenticator enrollment and removal).
 */
export async function verifyPassword(identity, password) {
  const { rows } = await pool.query("SELECT * FROM lookup_app_user($1)", [identity]);
  const account = rows[0];
  const matches = await bcrypt.compare(String(password || ""), account?.password_hash ?? TIMING_HASH);
  return { account, matches: Boolean(account) && matches };
}

router.post("/register", async (req, res) => {
  const blocked = registerLimiter.blockedFor(req.ip);
  if (blocked) throw throttle(blocked);
  const body = req.body || {};
  const input = {
    full_name: text(body.full_name, { label: "Full name", max: 160 }),
    username: username(body.username),
    email: email(body.email),
  };
  const password = newPassword(body.password, { usernameValue: input.username });
  registerLimiter.hit(req.ip);
  const hash = await bcrypt.hash(password, 12);
  try {
    const { rows } = await pool.query("SELECT * FROM register_app_user($1, $2, $3, $4)", [
      input.full_name, input.username, input.email, hash,
    ]);
    res.status(201).json({ user: publicUser(rows[0]) });
  } catch (error) {
    if (error.code === "23505") throw conflict("That username or email is already registered.");
    throw error;
  }
});

router.post("/login", async (req, res) => {
  const identity = String(req.body?.identity ?? "").trim().slice(0, 254);
  const password = String(req.body?.password ?? "");
  if (!identity || !password) throw badRequest("Enter your username or email and your password.");

  const identityKey = identity.toLowerCase();
  const blocked = Math.max(ipLimiter.blockedFor(req.ip), identityLimiter.blockedFor(identityKey));
  if (blocked) throw throttle(blocked);

  const { account, matches } = await verifyPassword(identity, password);
  if (!matches || account.account_status !== "active") {
    ipLimiter.hit(req.ip);
    identityLimiter.hit(identityKey);
    const reason = !account
      ? "Unknown account."
      : !matches
        ? "Incorrect password."
        : "Account is disabled.";
    const event = {
      action: "login_failed", verification_status: "failed", access_decision: "denied", rejection_reason: reason,
    };
    // Unknown accounts are logged without a user id (no attempted identity is stored).
    await (account
      ? withUserTransaction(account, (client) => logEvent(client, account, event))
      : withUserTransaction(null, (client) => logEvent(client, null, event))
    ).catch((error) => console.error("Audit write failed:", error.message));
    throw new HttpError(401, "Invalid credentials or inactive account.", "INVALID_CREDENTIALS");
  }

  identityLimiter.reset(identityKey);
  const user = await withUserTransaction(account, async (client) => {
    const { rows } = await client.query(
      "UPDATE users SET last_login_at = now() WHERE id = $1 RETURNING id, full_name, username, email, role, account_status, created_at, last_login_at",
      [account.id],
    );
    await logEvent(client, account, { action: "login", access_decision: "granted" });
    return rows[0];
  });
  const token = signToken(user);
  res.json({ token, user: publicUser(user), expires_at: new Date(jwt.decode(token).exp * 1000).toISOString() });
});

router.get("/me", authenticate, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

router.post("/logout", authenticate, async (req, res) => {
  await withUserTransaction(req.user, (client) =>
    logEvent(client, req.user, { action: "logout", access_decision: "granted" }),
  );
  res.status(204).end();
});

export const reauthLimiter = createLimiter({ limit: 5, windowMs: 15 * 60_000 });

/** Requires the signed-in user's current password; failures are rate limited and audited. */
export async function requirePasswordReauth(user, password, purpose) {
  const key = `reauth:${user.id}`;
  const blocked = reauthLimiter.blockedFor(key);
  if (blocked) throw throttle(blocked);
  const { account, matches } = await verifyPassword(user.username, password);
  if (!matches || String(account.id) !== String(user.id)) {
    reauthLimiter.hit(key);
    await withUserTransaction(user, (client) =>
      logEvent(client, user, {
        action: "reauthentication_failed",
        verification_status: "failed",
        access_decision: "denied",
        rejection_reason: `Incorrect password while attempting to ${purpose}.`,
      }),
    ).catch(() => {});
    // 403, not 401: the session is still valid; only this confirmation failed.
    throw new HttpError(403, "Your password could not be confirmed.", "REAUTH_FAILED");
  }
  reauthLimiter.reset(key);
}

export default router;
