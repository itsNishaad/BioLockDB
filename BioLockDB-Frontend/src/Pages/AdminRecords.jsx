import { useEffect, useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import Shell from "../components/Shell";
import Badge from "../components/Badge";
import { api } from "../services/api";

const blank = {
  record_name: "",
  category: "",
  sensitivity_level: "normal",
  record_data: "{}",
};
export default function AdminRecords() {
  const [records, setRecords] = useState([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [sensitivity, setSensitivity] = useState("");
  const [offset, setOffset] = useState(0);
  const pageSize = 50;
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load(nextOffset = offset, filters = {}) {
    try {
      const { data } = await api.get("/records", {
        params: {
          domain: "banking",
          q: (filters.query ?? query).trim(),
          sensitivity: filters.sensitivity ?? sensitivity,
          limit: pageSize,
          offset: nextOffset,
        },
      });
      setRecords(data.records || []);
      setTotal(data.total || 0);
      setOffset(nextOffset);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    // The loader updates state only after its asynchronous API response.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    // Initial load intentionally uses the default filters; later loads are user-triggered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function reset() {
    setForm(blank);
    setEditing(null);
  }
  async function edit(record) {
    setError("");
    try {
      const { data } = await api.get(`/records/${record.id}`);
      setForm({
        ...data.record,
        record_data: JSON.stringify(data.record.record_data || {}, null, 2),
      });
      setEditing(record.id);
    } catch (e) {
      setError(e.message);
    }
  }
  async function save(e) {
    e.preventDefault();
    setError("");
    let record_data;
    try {
      record_data = JSON.parse(form.record_data || "{}");
    } catch {
      return setError("Record data must be valid JSON.");
    }
    setBusy(true);
    try {
      const payload = { ...form, record_data };
      if (editing) await api.put(`/records/${editing}`, payload);
      else await api.post("/records", payload);
      reset();
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(record) {
    if (!window.confirm(`Delete ${record.record_name}?`)) return;
    setError("");
    try {
      await api.delete(`/records/${record.id}`);
      await load();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <Shell admin title="Record management">
      <div className="welcome-row">
        <div>
          <h2>Transactions and classifications</h2>
          <p className="muted">
            Create transaction records, edit their content, and set sensitivity
            levels enforced by PostgreSQL.
          </p>
        </div>
      </div>
      <section className="panel form-panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">
              {editing ? "EDIT RECORD" : "NEW RECORD"}
            </span>
            <h3>
              {editing
                ? `Edit transaction #${editing}`
                : "Create a transaction"}
            </h3>
          </div>
          {editing && (
            <button className="outline-btn" onClick={reset}>
              Cancel edit
            </button>
          )}
        </div>
        {error && <div className="form-error">{error}</div>}
        <form className="record-admin-form" onSubmit={save}>
          <label className="field">
            <span>Transaction name / ID</span>
            <input
              required
              value={form.record_name}
              onChange={(e) =>
                setForm({ ...form, record_name: e.target.value })
              }
            />
          </label>
          <label className="field">
            <span>Category</span>
            <input
              required
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Sensitivity</span>
            <select
              value={form.sensitivity_level}
              onChange={(e) =>
                setForm({ ...form, sensitivity_level: e.target.value })
              }
            >
              {["public", "normal", "sensitive", "highly_sensitive"].map(
                (x) => (
                  <option key={x}>{x}</option>
                ),
              )}
            </select>
          </label>
          <label className="field span-two">
            <span>Protected record data (JSON)</span>
            <textarea
              rows={4}
              value={form.record_data}
              onChange={(e) =>
                setForm({ ...form, record_data: e.target.value })
              }
            />
          </label>
          <button className="primary-btn span-two" disabled={busy}>
            <Plus size={15} />
            {busy ? "Saving…" : editing ? "Save changes" : "Create transaction"}
          </button>
        </form>
      </section>
      <section className="panel">
        <form
          className="filter-row"
          onSubmit={(event) => {
            event.preventDefault();
            load(0);
          }}
        >
          <div className="search-box">
            <input
              aria-label="Search transactions"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search transaction ID, category, or customer ID"
            />
          </div>
          <select
            aria-label="Filter by sensitivity"
            value={sensitivity}
            onChange={(event) => {
              const value = event.target.value;
              setSensitivity(value);
              setOffset(0);
              load(0, { sensitivity: value });
            }}
          >
            <option value="">All classifications</option>
            {["public", "normal", "sensitive", "highly_sensitive"].map(
              (level) => (
                <option key={level} value={level}>
                  {level.replaceAll("_", " ")}
                </option>
              ),
            )}
          </select>
          <button className="outline-btn" type="submit">
            Search
          </button>
        </form>
        {error && <div className="form-error">{error}</div>}
        <div className="panel-heading">
          <div>
            <span className="eyebrow">DATABASE</span>
            <h3>All transactions</h3>
          </div>
          <span className="badge">{total.toLocaleString()} transactions</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>RECORD</th>
                <th>CATEGORY</th>
                <th>SENSITIVITY</th>
                <th>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.record_name}</strong>
                    <small>#{r.id}</small>
                  </td>
                  <td>{r.category}</td>
                  <td>
                    <Badge
                      tone={
                        r.sensitivity_level.includes("sensitive")
                          ? "warn"
                          : "blue"
                      }
                    >
                      {r.sensitivity_level.replaceAll("_", " ")}
                    </Badge>
                  </td>
                  <td>
                    <button className="row-action" onClick={() => edit(r)}>
                      <Pencil size={14} /> Edit
                    </button>
                    <button
                      className="row-action danger-link"
                      onClick={() => remove(r)}
                    >
                      <Trash2 size={14} /> Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > pageSize && (
          <div className="form-actions">
            <button
              className="outline-btn"
              disabled={offset === 0}
              onClick={() => load(Math.max(0, offset - pageSize))}
            >
              Previous
            </button>
            <span className="muted">
              Showing {offset + 1}–{Math.min(offset + records.length, total)} of {total.toLocaleString()}
            </span>
            <button
              className="outline-btn"
              disabled={offset + records.length >= total}
              onClick={() => load(offset + pageSize)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </Shell>
  );
}
