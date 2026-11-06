import { useEffect, useState } from "react";
import {
  Activity,
  Database,
  Fingerprint,
  LockKeyhole,
  ShieldAlert,
  Users,
} from "lucide-react";
import { Route, Routes } from "react-router-dom";
import Shell from "../components/Shell";
import Badge from "../components/Badge";
import { api } from "../services/api";
import AdminUsers from "./AdminUsers";
import AdminRecords from "./AdminRecords";
import AdminRequests from "./AdminRequests";
import AdminAudit from "./AdminAudit";
import AdminCustomers from "./AdminCustomers";

function Overview() {
  const [stats, setStats] = useState(null);
  const [logs, setLogs] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([api.get("/audit/statistics"), api.get("/audit/logs")])
      .then(([s, l]) => {
        setStats(s.data);
        setLogs(l.data.logs || []);
      })
      .catch((e) => setError(e.message));
  }, []);
  const cards = [
    ["Total users", stats?.users, Users],
    ["Transactions", stats?.records, Database],
    ["Sensitive transactions", stats?.sensitive, LockKeyhole],
    ["Access granted", stats?.granted, Activity],
    ["Access denied", stats?.denied, ShieldAlert],
    ["Failed WebAuthn", stats?.failed_webauthn, Fingerprint],
  ];
  return (
    <Shell admin title="Security overview">
      <div className="welcome-row">
        <div>
          <h2>Security overview</h2>
          <p className="muted">
            Review identity, data access and security decisions.
          </p>
        </div>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="stats-grid">
        {cards.map(([name, value, Icon]) => (
          <div className="stat-card" key={name}>
            <div className="stat-top">
              <span>{name}</span>
              <Icon size={18} />
            </div>
            <strong>{value ?? "—"}</strong>
            <small>Live database statistics</small>
          </div>
        ))}
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">SYSTEM-WIDE AUDIT</span>
            <h3>Recent security events</h3>
          </div>
        </div>
        <AuditRows rows={logs.slice(0, 8)} />
        {!logs.length && !error && (
          <p className="empty-state">No security events recorded yet.</p>
        )}
      </section>
    </Shell>
  );
}
export function AuditRows({ rows }) {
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
export default function Admin() {
  return (
    <Routes>
      <Route index element={<Overview />} />
      <Route path="users" element={<AdminUsers />} />
      <Route path="customers" element={<AdminCustomers />} />
      <Route path="records" element={<AdminRecords />} />
      <Route path="requests" element={<AdminRequests />} />
      <Route path="audit" element={<AdminAudit />} />
      <Route path="security" element={<AdminAudit security />} />
      <Route path="*" element={<Overview />} />
    </Routes>
  );
}
