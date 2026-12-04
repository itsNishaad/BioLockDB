import { withUserTransaction } from "../db.js";

/**
 * Writes an access-log entry inside an existing transaction. Never pass record payloads in
 * details; the audit log stores identifiers and decisions only.
 */
export function logEvent(client, user, event) {
  return client.query(
    `INSERT INTO access_logs(user_id, record_id, action, verification_status, access_decision, rejection_reason, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      user ? user.id : null,
      event.record_id || null,
      event.action,
      event.verification_status || "not_required",
      event.access_decision,
      event.rejection_reason || null,
      event.details || {},
    ],
  );
}

/** Logs in a separate transaction, e.g. after the main transaction rolled back. Never throws. */
export function logEventSeparately(user, event) {
  return withUserTransaction(user, (client) => logEvent(client, user, event)).catch((error) => {
    console.error("Audit write failed:", error.message);
  });
}
