import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import Shell from "../components/Shell";
import Badge from "../components/Badge";
import { api } from "../services/api";

function AuditRows({ rows }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>USER</th>
            <th>RECORD</th>
            <th>ACTION</th>
            <th>VERIFICATION</th>
            <th>DECISION</th>
            <th>TIME</th>
            <th>DETAIL</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.log_id || x.id}>
              <td>{x.username || x.user_id || "Unknown"}</td>
              <td>{x.record_id ? `#${x.record_id}` : "—"}</td>
              <td>{x.action?.replaceAll("_", " ")}</td>
              <td>{x.verification_status}</td>
              <td>
                <Badge tone={x.access_decision === "granted" ? "good" : "warn"}>
                  {x.access_decision}
                </Badge>
              </td>
              <td>{new Date(x.created_at).toLocaleString()}</td>
              <td>{x.rejection_reason || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AdminAudit({ security = false }) {
  const [logs, setLogs] = useState([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  useEffect(() => {
    api
      .get("/audit/logs")
      .then((r) => setLogs(r.data.logs || []))
      .catch((e) => setError(e.message));
  }, []);
  const shown = useMemo(
    () =>
      logs.filter((x) => {
        const text =
          `${x.username || ""} ${x.action || ""} ${x.access_decision || ""} ${x.rejection_reason || ""}`.toLowerCase();
        const isSecurity = ["webauthn_authentication", "login_failed"].includes(
          x.action,
        );
        return (
          text.includes(query.toLowerCase()) &&
          (filter === "all" ||
            (filter === "denied" && x.access_decision === "denied") ||
            (filter === "failed" &&
              isSecurity &&
              x.verification_status === "failed"))
        );
      }),
    [logs, query, filter],
  );
  return (
    <Shell admin title={security ? "Security monitoring" : "Audit logs"}>
      <div className="welcome-row">
        <div>
          <h2>
            {security
              ? "Authentication and security events"
              : "System audit trail"}
          </h2>
          <p className="muted">
            {security
              ? "Review failed sign-ins, WebAuthn failures and denied access."
              : "Review security events and database access decisions."}
          </p>
        </div>
      </div>
      <section className="panel">
        <div className="filter-row">
          <div className="search-box">
            <Search size={16} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search users, actions, reasons"
            />
          </div>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All events</option>
            <option value="denied">Denied access</option>
            <option value="failed">Failed verification</option>
          </select>
        </div>
        {error && <div className="form-error">{error}</div>}
        <AuditRows rows={shown} />
        {!shown.length && !error && (
          <p className="empty-state">No matching security events.</p>
        )}
      </section>
    </Shell>
  );
}
