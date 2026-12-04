import { Link } from "react-router-dom";
import { actionLabel, describeDetails } from "../lib/labels";
import { formatDateTime, formatRelative } from "../lib/format";
import { DecisionBadge, VerificationBadge } from "./ui";

/**
 * Audit events as a table. Used by the admin overview, audit log, security monitoring and
 * user detail views. Payloads are never part of an audit entry.
 */
export default function AuditTable({ logs, showActor = true, showRecord = true, compact = false, empty = "No events." }) {
  if (!logs.length) return <p className="muted text-sm" style={{ padding: 20 }}>{empty}</p>;
  return (
    <div className="table-wrap">
      <table className="table table--stack">
        <thead>
          <tr>
            <th>Event</th>
            {showActor && <th>Actor</th>}
            {showRecord && <th>Record</th>}
            <th>Decision</th>
            {!compact && <th>Verification</th>}
            <th>Time</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((log) => {
            const detail = describeDetails(log);
            return (
              <tr key={log.id}>
                <td data-label="Event">
                  <div>
                    <span className="cell-primary">{actionLabel(log.action)}</span>
                    {detail && <span className="cell-meta cell-clamp">{detail}</span>}
                  </div>
                </td>
                {showActor && (
                  <td data-label="Actor">
                    <div>
                      <span className="cell-primary">
                        {log.actor_username || (log.action === "login_failed" ? "Unknown account" : "System")}
                      </span>
                      {log.target_username && log.target_username !== log.actor_username && (
                        <span className="cell-meta">on {log.target_username}</span>
                      )}
                    </div>
                  </td>
                )}
                {showRecord && (
                  <td data-label="Record">
                    {log.record_id ? (
                      <Link className="table-link mono" to={`/records/${log.record_id}`}>
                        {log.record_name || `#${log.record_id}`}
                      </Link>
                    ) : (
                      <span className="subtle">—</span>
                    )}
                  </td>
                )}
                <td data-label="Decision">
                  <DecisionBadge decision={log.access_decision} />
                </td>
                {!compact && (
                  <td data-label="Verification">
                    <VerificationBadge status={log.verification_status} />
                  </td>
                )}
                <td data-label="Time" title={formatDateTime(log.created_at)}>
                  {compact ? formatRelative(log.created_at) : formatDateTime(log.created_at)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
