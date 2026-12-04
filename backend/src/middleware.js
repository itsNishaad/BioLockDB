import jwt from "jsonwebtoken";
import { config } from "./config.js";
import { withUserTransaction } from "./db.js";
import { HttpError, forbidden } from "./lib/errors.js";

export const USER_COLUMNS =
  "id, full_name, username, email, role, account_status, created_at, last_login_at";

export function signToken(user) {
  return jwt.sign({ sub: String(user.id), username: user.username }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
    issuer: "biolockdb",
    algorithm: "HS256",
  });
}

/**
 * Verifies the JWT, then loads the user from PostgreSQL on every request so that role
 * changes and deactivation take effect immediately. The role in the token is never trusted.
 */
export async function authenticate(req, _res, next) {
  const match = /^Bearer\s+(\S+)$/i.exec(req.get("authorization") || "");
  if (!match) throw new HttpError(401, "Sign in is required.", "AUTH_REQUIRED");

  let claims;
  try {
    claims = jwt.verify(match[1], config.jwtSecret, { issuer: "biolockdb", algorithms: ["HS256"] });
  } catch {
    throw new HttpError(401, "Your session has expired. Sign in again.", "SESSION_EXPIRED");
  }
  const userId = String(claims.sub ?? claims.id ?? "");
  if (!/^\d+$/.test(userId)) throw new HttpError(401, "Your session is invalid. Sign in again.", "SESSION_INVALID");

  const { rows } = await withUserTransaction({ id: userId, role: "" }, (client) =>
    client.query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [userId]),
  );
  const user = rows[0];
  if (!user || user.account_status !== "active")
    throw new HttpError(401, "This account is inactive or unavailable.", "ACCOUNT_INACTIVE");
  req.user = user;
  next();
}

export function requireAdmin(req, _res, next) {
  if (req.user?.role !== "admin") throw forbidden("Administrator access is required.");
  next();
}

export const publicUser = (row) => ({
  id: row.id,
  full_name: row.full_name,
  username: row.username,
  email: row.email,
  role: row.role,
  account_status: row.account_status,
  created_at: row.created_at,
  last_login_at: row.last_login_at ?? null,
});
