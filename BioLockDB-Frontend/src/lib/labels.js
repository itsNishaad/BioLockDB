// Display vocabulary shared by every page, so the same state always reads the same way.

export const SENSITIVITY = {
  public: { label: "Public", tone: "neutral", description: "Readable by any signed-in user." },
  normal: { label: "Normal", tone: "primary", description: "Readable by the assigned account owner." },
  sensitive: {
    label: "Sensitive",
    tone: "warning",
    description: "Requires administrator approval and fresh device verification for each read.",
  },
  highly_sensitive: {
    label: "Highly sensitive",
    tone: "serious",
    description: "Requires a single-use approval (valid up to 24 hours) and fresh device verification.",
  },
};
export const SENSITIVITY_LEVELS = Object.keys(SENSITIVITY);

export const ACCESS_STATE = {
  open: { label: "Open", tone: "success" },
  approval_required: { label: "Approval required", tone: "neutral" },
  pending: { label: "Approval pending", tone: "warning" },
  verification_required: { label: "Verify to open", tone: "primary" },
};

export const REQUEST_STATUS = {
  pending: { label: "Pending", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
  revoked: { label: "Revoked", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
  used: { label: "Used", tone: "neutral" },
};

export const VERIFICATION = {
  verified: { label: "Verified", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  expired: { label: "Expired", tone: "warning" },
  not_required: { label: "Not required", tone: "neutral" },
};

const ACTIONS = {
  login: "Signed in",
  logout: "Signed out",
  login_failed: "Failed sign-in",
  account_created: "Account created",
  record_read: "Record opened",
  sensitive_record_read: "Protected record opened",
  record_update: "Record update",
  record_delete: "Record deletion",
  record_created: "Record created",
  record_updated: "Record edited",
  record_deleted: "Record deleted",
  record_classification_changed: "Classification changed",
  access_request_submitted: "Access requested",
  access_request_approved: "Request approved",
  access_request_rejected: "Request rejected",
  access_request_revoked: "Approval revoked",
  access_request_cancelled: "Request cancelled",
  webauthn_authentication: "Device verification",
  authenticator_registered: "Authenticator added",
  authenticator_removed: "Authenticator removed",
  authenticator_registration_failed: "Authenticator setup failed",
  reauthentication_failed: "Password confirmation failed",
  password_reset: "Password reset",
  user_role_changed: "Role changed",
  user_status_changed: "Account status changed",
  user_profile_updated: "Profile updated",
  customer_assigned: "Customer assigned",
  customer_unassigned: "Customer unassigned",
  customer_reassigned: "Customer reassigned",
};

export const actionLabel = (action) =>
  ACTIONS[action] || String(action || "").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const ROLE_LABEL = { admin: "Administrator", user: "Standard user" };

/** Human-readable summary of an audit entry's details (never contains record payloads). */
export function describeDetails(entry) {
  const d = entry.details || {};
  if (d.from && d.to) return `${d.from.replace(/_/g, " ")} → ${d.to.replace(/_/g, " ")}`;
  if (Array.isArray(d.fields)) return `Fields: ${d.fields.join(", ").replace(/_/g, " ")}`;
  if (d.customer_id) return `Customer ${d.customer_id}`;
  if (d.expires_at) return `Valid until ${new Date(d.expires_at).toLocaleString()}`;
  if (d.by_administrator) return "Removed by an administrator";
  if (d.note) return d.note;
  return entry.rejection_reason || "";
}
