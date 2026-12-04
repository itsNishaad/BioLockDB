// Shared description of record access states. PostgreSQL remains the authority: these
// expressions only explain to the client what the database policy will require.

/** SQL expression for a request's effective status (approved approvals can expire or be used). */
export const effectiveStatusSql = (req, level) => `CASE
  WHEN ${req}.request_status = 'approved' AND ${req}.consumed_at IS NOT NULL THEN 'used'
  WHEN ${req}.request_status = 'approved' AND (
    (${req}.expires_at IS NOT NULL AND ${req}.expires_at <= now())
    OR (${level} = 'highly_sensitive' AND ${req}.expires_at IS NULL)) THEN 'expired'
  ELSE ${req}.request_status END`;

/** SQL expression for the caller's access state on catalog row `r`. */
export const accessStateSql = (isAdmin) =>
  isAdmin
    ? `CASE WHEN r.sensitivity_level IN ('public','normal') THEN 'open' ELSE 'verification_required' END`
    : `CASE WHEN r.sensitivity_level IN ('public','normal') THEN 'open'
        WHEN app_has_valid_approval(r.id, r.sensitivity_level) THEN 'verification_required'
        WHEN EXISTS (SELECT 1 FROM access_requests x WHERE x.record_id = r.id
                     AND x.user_id = app_user_id() AND x.request_status = 'pending') THEN 'pending'
        ELSE 'approval_required' END`;

/** Latest request of the current user for catalog row `r`, as a LATERAL join. */
export const latestRequestJoin = `LEFT JOIN LATERAL (
  SELECT ar.id, ar.request_status, ar.expires_at, ar.consumed_at, ar.decided_at, ar.created_at, ar.decision_note
  FROM access_requests ar
  WHERE ar.record_id = r.id AND ar.user_id = app_user_id()
  ORDER BY ar.created_at DESC, ar.id DESC LIMIT 1) lr ON true`;

export function requirements(level, isAdmin) {
  if (level === "public" || level === "normal")
    return { approval: false, verification: false, single_use_approval: false };
  return {
    approval: !isAdmin,
    verification: true,
    single_use_approval: !isAdmin && level === "highly_sensitive",
  };
}

export const ACCESS_STATES = ["open", "approval_required", "pending", "verification_required"];
