import { useEffect, useState } from "react";
import Shell from "../components/Shell";
import Badge from "../components/Badge";
import { api } from "../services/api";

export default function AdminRequests() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null);
  async function load() {
    try {
      const { data } = await api.get("/access/requests");
      setItems(data.requests || []);
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    // The loader updates state only after its asynchronous API response.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);
  async function decide(item, status) {
    setBusy(item.id);
    setError("");
    try {
      await api.patch(`/access/requests/${item.id}`, {
        request_status: status,
      });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Shell admin title="Access requests">
      <div className="welcome-row">
        <div>
          <h2>Review access requests</h2>
          <p className="muted">
            Record each decision by approving or rejecting pending requests.
          </p>
        </div>
      </div>
      <section className="panel">
        {error && <div className="form-error">{error}</div>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>USER</th>
                <th>RECORD</th>
                <th>REASON</th>
                <th>STATUS</th>
                <th>SUBMITTED</th>
                <th>DECISION</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.id}>
                  <td>{x.username}</td>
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
                  <td>
                    {x.request_status === "pending" ? (
                      <>
                        <button
                          className="row-action"
                          disabled={busy === x.id}
                          onClick={() => decide(x, "approved")}
                        >
                          Approve
                        </button>
                        <button
                          className="row-action danger-link"
                          disabled={busy === x.id}
                          onClick={() => decide(x, "rejected")}
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!items.length && !error && (
          <p className="empty-state">No access requests are pending.</p>
        )}
      </section>
    </Shell>
  );
}
