import { useEffect, useState } from "react";
import { Routes, Route, useNavigate, useParams } from "react-router-dom";
import { startAuthentication } from "@simplewebauthn/browser";
import { Search, LockKeyhole, ArrowUpRight, Fingerprint } from "lucide-react";
import Shell from "../components/Shell";
import Badge from "../components/Badge";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";

function Explorer() {
  const [records, setRecords] = useState([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [sensitivity, setSensitivity] = useState("All levels");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState(null);
  const [reason, setReason] = useState("");
  const [requestMessage, setRequestMessage] = useState("");
  const [requestBusy, setRequestBusy] = useState(false);
  const navigate = useNavigate();
  const { user } = useAuth();
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const { data } = await api.get("/records", {
          params: {
            q: query,
            sensitivity: sensitivity === "All levels" ? "" : sensitivity,
            domain: "banking",
            limit: 100,
            offset: 0,
          },
        });
        if (active) {
          setRecords(data.records || []);
          setTotal(data.total || 0);
        }
      } catch (e) {
        if (active) setError(e.message);
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, sensitivity]);
  async function loadMore() {
    setLoadingMore(true);
    setError("");
    try {
      const { data } = await api.get("/records", {
        params: {
          q: query,
          sensitivity: sensitivity === "All levels" ? "" : sensitivity,
          domain: "banking",
          limit: 100,
          offset: records.length,
        },
      });
      setRecords((current) => [...current, ...(data.records || [])]);
      setTotal(data.total || 0);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoadingMore(false);
    }
  }
  async function submitRequest(event) {
    event.preventDefault();
    if (!selected || !reason.trim()) return;
    setRequestBusy(true);
    setRequestMessage("");
    try {
      await api.post("/access/request", {
        record_id: selected.id,
        request_reason: reason.trim(),
      });
      setRequestMessage(
        "Request submitted. Track its status under Access requests.",
      );
      setReason("");
      setSelected(null);
    } catch (e) {
      setRequestMessage(e.message);
    } finally {
      setRequestBusy(false);
    }
  }
  return (
    <Shell title="Transaction explorer">
      <div className="welcome-row">
        <div>
          <h2>Explore transactions</h2>
          <p className="muted">
            Listings show metadata only. The backend and database authorize
            every content request.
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
              placeholder="Search by name or category"
            />
          </div>
          <select
            value={sensitivity}
            onChange={(e) => setSensitivity(e.target.value)}
          >
            <option>All levels</option>
            {["public", "normal", "sensitive", "highly_sensitive"].map((x) => (
              <option key={x} value={x}>
                {x.replace("_", " ")}
              </option>
            ))}
          </select>
        </div>
        {error && (
          <p className="muted">
            {error} Connect the backend to load live records.
          </p>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>TRANSACTION</th>
                <th>CATEGORY</th>
                <th>SENSITIVITY</th>
                <th>ACCESS</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.record_name}</strong>
                    <small>Database row #{r.id}</small>
                  </td>
                  <td>{r.category}</td>
                  <td>
                    <Badge
                      tone={
                        String(r.sensitivity_level).includes("sensitive")
                          ? "warn"
                          : "blue"
                      }
                    >
                      {r.sensitivity_level?.replace("_", " ")}
                    </Badge>
                  </td>
                  <td>
                    <span className="muted">
                      {["sensitive", "highly_sensitive"].includes(
                        r.sensitivity_level,
                      )
                        ? user?.role === "admin"
                          ? "Administrator access"
                          : r.request_status === "approved"
                            ? "Approved · step-up required"
                            : r.request_status === "pending"
                              ? "Pending admin approval"
                              : r.request_status === "rejected"
                                ? "Request rejected"
                                : "Approval required"
                        : "Policy checked by server"}
                    </span>
                  </td>
                  <td>
                    <div className="row-actions">
                      {user?.role === "admin" ||
                      !["sensitive", "highly_sensitive"].includes(
                        r.sensitivity_level,
                      ) ||
                      r.request_status === "approved" ? (
                        <button
                          className="row-action"
                          onClick={() => navigate(`/records/${r.id}`)}
                        >
                          Open <ArrowUpRight size={14} />
                        </button>
                      ) : r.request_status === "pending" ? (
                        <span className="muted">Pending</span>
                      ) : (
                        <button
                          className="row-action"
                          onClick={() => {
                            setSelected(r);
                            setRequestMessage("");
                          }}
                        >
                          {r.request_status === "rejected"
                            ? "Request again"
                            : "Request access"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!records.length && !loading && !error && (
          <p className="muted empty-state">
            No transactions match those filters.
          </p>
        )}
        <div className="table-note">
          Showing {records.length.toLocaleString()} of {total.toLocaleString()} transactions
          {loading && " · Loading…"}
        </div>
        {records.length < total && !loading && (
          <button
            className="outline-btn"
            onClick={loadMore}
            disabled={loadingMore}
          >
            {loadingMore ? "Loading…" : "Load more transactions"}
          </button>
        )}
        {selected && (
          <form className="request-form" onSubmit={submitRequest}>
            <div>
              <span className="eyebrow">ACCESS REQUEST</span>
              <h3>{selected.record_name}</h3>
            </div>
            <label className="field">
              <span>Reason for access</span>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                maxLength={2000}
                rows={3}
                placeholder="Explain why you need this transaction"
              />
            </label>
            <div className="form-actions">
              <button className="primary-btn" disabled={requestBusy}>
                {requestBusy ? "Submitting…" : "Submit request"}
              </button>
              <button
                type="button"
                className="outline-btn"
                onClick={() => setSelected(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {requestMessage && (
          <p
            className={
              requestMessage.includes("submitted")
                ? "success-note"
                : "form-error"
            }
          >
            {requestMessage}
          </p>
        )}
        <div className="table-note">
          <LockKeyhole size={14} /> Sensitive transaction details are only returned
          after fresh device verification.
        </div>
      </section>
    </Shell>
  );
}
function RecordAccess() {
  const { id } = useParams();
  const [record, setRecord] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsVerify, setNeedsVerify] = useState(false);
  const [needsApproval, setNeedsApproval] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    api
      .get(`/records/${id}`)
      .then((r) => setRecord(r.data.record))
      .catch((e) => {
        if (e.response?.status === 403) setNeedsApproval(true);
        else if (e.response?.status === 404) setNeedsVerify(true);
        else setError(e.message);
      });
  }, [id]);
  async function readSensitive() {
    setBusy(true);
    setError("");
    try {
      const { data: options } = await api.post(
        "/webauthn/authenticate/options",
        { record_id: id },
      );
      const response = await startAuthentication({ optionsJSON: options });
      const { data: verified } = await api.post(
        "/webauthn/authenticate/verify",
        { ...response, record_id: id },
      );
      const result = await api.post(
        `/records/${id}/access`,
        {},
        { headers: { "x-biometric-authorization": verified.authorization } },
      );
      setRecord(result.data.record);
      setNeedsVerify(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Shell title="Transaction access">
      <section className="panel security-settings">
        <div className="security-symbol large">
          {needsVerify ? <Fingerprint size={34} /> : <LockKeyhole size={30} />}
        </div>
        <span className="eyebrow">PROTECTED TRANSACTION</span>
        {record ? (
          <>
            <h2>{record.record_name}</h2>
            <p className="muted">
              Category: {record.category} · Classification:{" "}
              {record.sensitivity_level}
            </p>
            <pre className="record-data">
              {JSON.stringify(record.record_data, null, 2)}
            </pre>
            <p className="security-foot">
              Transaction details returned after the protected database check.
            </p>
          </>
        ) : (
          <>
            <h2>
              {needsApproval
                ? "Administrator approval required"
                : needsVerify
                ? "Fresh device verification required"
                : "Loading record details"}
            </h2>
            <p className="muted">
              {needsApproval
                ? "Submit an access request from the transaction explorer. An administrator must approve it before you can verify and open this transaction."
                : "Sensitive content remains hidden until the server verifies your authenticator and PostgreSQL authorizes a one-time read. Your device may use a fingerprint, face, PIN, or another supported local method."}
            </p>
            {needsVerify && (
              <button
                className="primary-btn"
                onClick={readSensitive}
                disabled={busy}
              >
                {busy
                  ? "Waiting for your authenticator…"
                  : "Verify and open record"}
              </button>
            )}
          </>
        )}
        {error && <div className="form-error">{error}</div>}
        <button className="outline-btn" onClick={() => navigate("/records")}>
          Back to transactions
        </button>
      </section>
    </Shell>
  );
}
export default function Records() {
  return (
    <Routes>
      <Route index element={<Explorer />} />
      <Route path=":id" element={<RecordAccess />} />
    </Routes>
  );
}
