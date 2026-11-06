import { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Clock3,
  CreditCard,
  Database,
  Fingerprint,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import { Link, Route, Routes } from "react-router-dom";
import Badge from "../components/Badge";
import Shell from "../components/Shell";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";

function Overview() {
  const { user } = useAuth();
  const [records, setRecords] = useState([]);
  const [recordTotal, setRecordTotal] = useState(0);
  const [sensitiveTotal, setSensitiveTotal] = useState(0);
  const [authenticatorCount, setAuthenticatorCount] = useState(0);
  const [requests, setRequests] = useState([]);
  const [logs, setLogs] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([
      api.get("/records?limit=5&domain=banking"),
      api.get("/access/requests"),
      api.get("/access/history"),
      api.get("/webauthn/credentials"),
    ])
      .then(([r, q, h, a]) => {
        setRecords(r.data.records || []);
        setRecordTotal(r.data.total || 0);
        setSensitiveTotal(r.data.sensitive || 0);
        setRequests(q.data.requests || []);
        setLogs(h.data.logs || []);
        setAuthenticatorCount(a.data.credentials?.length || 0);
      })
      .catch((e) => setError(e.message));
  }, []);
  const month = new Date();
  month.setDate(1);
  month.setHours(0, 0, 0, 0);
  const verified = logs.filter(
    (x) => x.access_decision === "granted" && new Date(x.created_at) >= month,
  ).length;
  const stats = [
    [
      "Accessible transactions",
      recordTotal,
      Database,
      "Listed by database policy",
    ],
    [
      "Sensitive transactions",
      sensitiveTotal,
      LockKeyhole,
      "Approval and fresh verification required",
    ],
    [
      "Pending requests",
      requests.filter((r) => r.request_status === "pending").length,
      Clock3,
      "Your submitted requests",
    ],
    ["Successful this month", verified, ShieldCheck, "Verified access events"],
  ];
  return (
    <>
      <div className="welcome-row">
        <div>
          <h2>Good morning</h2>
          <p className="muted">
            Your transactions and security activity at a glance.
          </p>
        </div>
        <Link className="outline-btn" to="/records">
          Explore transactions <ArrowUpRight size={16} />
        </Link>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="stats-grid">
        {stats.map(([label, value, Icon, caption]) => (
          <div className="stat-card" key={label}>
            <div className="stat-top">
              <span>{label}</span>
              <Icon size={18} />
            </div>
            <strong>{value}</strong>
            <small>{caption}</small>
          </div>
        ))}
      </div>
      <div className="content-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">YOUR DATA</span>
              <h3>Recent transactions</h3>
            </div>
            <Link to="/records" className="subtle-link">
              View all <ArrowUpRight size={14} />
            </Link>
          </div>
          {records.slice(0, 5).map((r) => (
            <div className="record-row" key={r.id}>
              <div className="record-icon">
                <CreditCard size={16} />
              </div>
              <div className="record-info">
                <strong>{r.record_name}</strong>
                <small>
                  {r.category} · {new Date(r.created_at).toLocaleDateString()}
                </small>
              </div>
              <Badge
                tone={
                  r.sensitivity_level.includes("sensitive") ? "warn" : "blue"
                }
              >
                {r.sensitivity_level.replaceAll("_", " ")}
              </Badge>
              {user?.role === "admin" ||
              r.sensitivity_level === "normal" ||
              r.sensitivity_level === "public" ? (
                <Link className="row-action" to={`/records/${r.id}`}>
                  View transaction
                </Link>
              ) : r.request_status === "approved" ? (
                <Link className="row-action" to={`/records/${r.id}`}>
                  Verify & view
                </Link>
              ) : r.request_status === "pending" ? (
                <span className="row-action">Approval pending</span>
              ) : (
                <Link className="row-action" to="/records">
                  Request access
                </Link>
              )}
            </div>
          ))}
          {!records.length && (
            <p className="empty-state">
              No transactions are available. Ask an administrator to assign a
              customer ID to your account.
            </p>
          )}
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">ACCOUNT SECURITY</span>
              <h3>Device verification</h3>
            </div>
            <Fingerprint size={18} />
          </div>
          <p className="muted">
            {authenticatorCount
              ? `${authenticatorCount} authenticator${authenticatorCount === 1 ? "" : "s"} ready for sensitive transaction verification.`
              : "Register a passkey or platform authenticator to verify sensitive transactions."}
          </p>
          <Link
            to="/security"
            className="outline-btn wide"
            style={{ marginTop: 18 }}
          >
            {authenticatorCount
              ? "Manage authenticators"
              : "Register an authenticator"}{" "}
            <ArrowUpRight size={15} />
          </Link>
          <div className="security-foot">
            <ShieldCheck size={15} /> Row-level access controls enabled
          </div>
        </section>
      </div>
      <section className="panel activity-panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">AUDIT TRAIL</span>
            <h3>Recent activity</h3>
          </div>
          <Link to="/dashboard/history" className="subtle-link">
            Full history <ArrowUpRight size={14} />
          </Link>
        </div>
        {logs.slice(0, 5).map((item) => (
          <div className="activity-row" key={item.id}>
            <span className="activity-dot" />
            <div>
              <strong>{item.action.replaceAll("_", " ")}</strong>
              <small>{new Date(item.created_at).toLocaleString()}</small>
            </div>
            <Badge tone={item.access_decision === "granted" ? "good" : "warn"}>
              {item.access_decision}
            </Badge>
          </div>
        ))}
        {!logs.length && (
          <p className="empty-state">
            <Activity size={18} /> Access events will appear here.
          </p>
        )}
      </section>
    </>
  );
}

function Requests() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    api
      .get("/access/requests")
      .then((r) => setItems(r.data.requests || []))
      .catch((e) => setError(e.message));
  }, []);
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">ACCESS WORKFLOW</span>
          <h3>My access requests</h3>
        </div>
        <Link className="outline-btn" to="/records">
          Request access
        </Link>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>RECORD</th>
              <th>REASON</th>
              <th>STATUS</th>
              <th>SUBMITTED</th>
            </tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.id}>
                <td>
                  <strong>{x.record_name}</strong>
                  <small>#{x.record_id}</small>
                </td>
                <td>{x.request_reason}</td>
                <td>
                  <Badge
                    tone={
                      x.request_status === "approved"
                        ? "good"
                        : x.request_status === "rejected"
                          ? "warn"
                          : "default"
                    }
                  >
                    {x.request_status}
                  </Badge>
                </td>
                <td>{new Date(x.created_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!items.length && !error && (
        <p className="empty-state">You have not submitted any requests yet.</p>
      )}
    </section>
  );
}
function History() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    api
      .get("/access/history")
      .then((r) => setItems(r.data.logs || []))
      .catch((e) => setError(e.message));
  }, []);
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">SECURITY AUDIT</span>
          <h3>My access history</h3>
        </div>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>RECORD</th>
              <th>ACTION</th>
              <th>VERIFICATION</th>
              <th>RESULT</th>
              <th>TIME</th>
              <th>DETAIL</th>
            </tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.id}>
                <td>#{x.record_id || "—"}</td>
                <td>{x.action.replaceAll("_", " ")}</td>
                <td>{x.verification_status}</td>
                <td>
                  <Badge
                    tone={x.access_decision === "granted" ? "good" : "warn"}
                  >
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
      {!items.length && !error && (
        <p className="empty-state">No access attempts have been recorded.</p>
      )}
    </section>
  );
}
function Profile() {
  const { user, updateProfile } = useAuth();
  const [form, setForm] = useState({
    full_name: user?.full_name || "",
    email: user?.email || "",
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function save(e) {
    e.preventDefault();
    setMessage("");
    setError("");
    try {
      await updateProfile(form);
      setMessage("Profile updated.");
    } catch (x) {
      setError(x.message);
    }
  }
  return (
    <section className="panel profile-panel">
      <span className="eyebrow">ACCOUNT</span>
      <h2>My profile</h2>
      <p className="muted">Update your name and email address.</p>
      <form className="profile-form" onSubmit={save}>
        <label className="field">
          <span>Full name</span>
          <input
            value={form.full_name}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Username</span>
          <input value={user?.username || ""} disabled />
        </label>
        <label className="field">
          <span>Email</span>
          <input
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Role</span>
          <input value={user?.role || "user"} disabled />
        </label>
        {error && <div className="form-error span-two">{error}</div>}
        {message && <p className="success-note span-two">{message}</p>}
        <button className="primary-btn span-two">Save profile</button>
      </form>
    </section>
  );
}
export default function Dashboard() {
  return (
    <Routes>
      <Route
        index
        element={
          <Shell>
            <Overview />
          </Shell>
        }
      />
      <Route
        path="requests"
        element={
          <Shell title="Access requests">
            <Requests />
          </Shell>
        }
      />
      <Route
        path="history"
        element={
          <Shell title="Access history">
            <History />
          </Shell>
        }
      />
      <Route
        path="profile"
        element={
          <Shell title="My profile">
            <Profile />
          </Shell>
        }
      />
      <Route
        path="*"
        element={
          <Shell>
            <Overview />
          </Shell>
        }
      />
    </Routes>
  );
}
