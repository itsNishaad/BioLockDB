import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Database, Fingerprint, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useToast } from "../context/ToastContext";
import { useAsync, useDebounced } from "../hooks/useAsync";
import { useDeviceVerification } from "../hooks/useDeviceVerification";
import { recordsApi } from "../services/api";
import { formatDate } from "../lib/format";
import { SENSITIVITY, SENSITIVITY_LEVELS } from "../lib/labels";
import Modal from "../Components/Modal";
import VerificationNotice from "../Components/VerificationNotice";
import { Field } from "../Components/forms";
import {
  Alert,
  Card,
  EmptyState,
  LoadError,
  PageHeader,
  Pagination,
  SensitivityBadge,
  SkeletonRows,
} from "../Components/ui";

const RANK = { public: 0, normal: 1, sensitive: 2, highly_sensitive: 3 };
const isProtected = (level) => level === "sensitive" || level === "highly_sensitive";

/**
 * Create or edit a record. Metadata changes need no verification, except lowering a protected
 * record's classification. Reading or changing a protected record's contents always needs a
 * fresh device verification, enforced by PostgreSQL.
 */
function RecordEditor({ record, onClose, onSaved }) {
  const creating = !record;
  const verification = useDeviceVerification(record?.id);
  const [form, setForm] = useState({
    record_name: record?.record_name || "",
    category: record?.category || "",
    sensitivity_level: record?.sensitivity_level || "normal",
    customer_id: record?.customer_id || "",
  });
  const [payload, setPayload] = useState(creating ? "{\n  \n}" : null);
  const [loadingPayload, setLoadingPayload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  const wasProtected = record && isProtected(record.sensitivity_level);
  const lowering = wasProtected && RANK[form.sensitivity_level] < RANK[record.sensitivity_level];
  const needsVerification = Boolean(record) && wasProtected && (payload !== null || lowering);

  async function loadPayload() {
    setError("");
    if (!wasProtected) {
      setLoadingPayload(true);
      try {
        const { record: full } = await recordsApi.read(record.id);
        setPayload(JSON.stringify(full.record_data, null, 2));
      } catch (caught) {
        setError(caught.message);
      } finally {
        setLoadingPayload(false);
      }
      return;
    }
    const result = await verification.run((authorization) => recordsApi.readProtected(record.id, authorization));
    if (result) {
      setPayload(JSON.stringify(result.record.record_data, null, 2));
      verification.reset();
    }
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (!form.record_name.trim() || !form.category.trim()) return setError("Record name and category are required.");
    const body = {
      record_name: form.record_name.trim(),
      category: form.category.trim(),
      sensitivity_level: form.sensitivity_level,
      customer_id: form.customer_id.trim() || null,
    };
    if (payload !== null) {
      try {
        const parsed = JSON.parse(payload || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
        body.record_data = parsed;
      } catch {
        return setError("Record contents must be a valid JSON object.");
      }
    }
    if (needsVerification) {
      const result = await verification.run((authorization) => recordsApi.update(record.id, body, authorization));
      if (result) onSaved("Record updated.");
      return;
    }
    setBusy(true);
    try {
      if (creating) await recordsApi.create(body);
      else await recordsApi.update(record.id, body);
      onSaved(creating ? "Record created." : "Record updated.");
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }

  const working = busy || verification.busy || loadingPayload;
  return (
    <Modal
      title={creating ? "Create record" : `Edit ${record.record_name}`}
      description={creating ? "New records are visible to the assigned customer's owner according to their classification." : undefined}
      onClose={onClose}
      busy={working}
      wide
    >
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Record name" value={form.record_name} onChange={set("record_name")} maxLength={200} autoFocus />
          <Field label="Category" value={form.category} onChange={set("category")} maxLength={80} />
          <Field
            as="select"
            label="Classification"
            value={form.sensitivity_level}
            onChange={set("sensitivity_level")}
            hint={SENSITIVITY[form.sensitivity_level].description}
          >
            {SENSITIVITY_LEVELS.map((level) => (
              <option key={level} value={level}>
                {SENSITIVITY[level].label}
              </option>
            ))}
          </Field>
          <Field
            label="Customer ID"
            optional
            value={form.customer_id}
            onChange={set("customer_id")}
            maxLength={80}
            hint="Records without a customer are visible only to administrators."
          />
        </div>
        {lowering && (
          <Alert tone="warning">
            Lowering a protected record’s classification exposes it to fewer checks, so it requires your device verification.
          </Alert>
        )}
        {payload === null ? (
          <div className="row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={loadPayload} disabled={working}>
              {wasProtected ? <Fingerprint size={14} aria-hidden="true" /> : <Pencil size={14} aria-hidden="true" />}
              {wasProtected ? "Verify to edit contents" : loadingPayload ? "Loading…" : "Edit contents"}
            </button>
            <span className="subtle">
              {wasProtected ? "Opening the contents uses one device verification; saving changes uses another." : "Opening the contents is audited."}
            </span>
          </div>
        ) : (
          <Field
            as="textarea"
            label="Record contents (JSON object)"
            className="mono"
            rows={12}
            value={payload}
            onChange={(event) => setPayload(event.target.value)}
            spellCheck={false}
          />
        )}
        <VerificationNotice stage={verification.stage} error={verification.error} />
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={working}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={working}>
            {needsVerification && <Fingerprint size={16} aria-hidden="true" />}
            {working ? "Working…" : needsVerification ? "Verify and save" : creating ? "Create record" : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteRecord({ record, onClose, onDeleted }) {
  const verification = useDeviceVerification(record.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const protectedRecord = isProtected(record.sensitivity_level);

  async function remove() {
    setError("");
    if (protectedRecord) {
      const done = await verification.run(async (authorization) => {
        await recordsApi.remove(record.id, authorization);
        return true;
      });
      if (done) onDeleted();
      return;
    }
    setBusy(true);
    try {
      await recordsApi.remove(record.id);
      onDeleted();
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }

  const working = busy || verification.busy;
  return (
    <Modal
      title={`Delete ${record.record_name}?`}
      description="The record is permanently removed. The deletion is recorded in the audit log."
      onClose={onClose}
      busy={working}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={working}>
            Cancel
          </button>
          <button className="btn btn-danger-solid" onClick={remove} disabled={working}>
            {protectedRecord && <Fingerprint size={16} aria-hidden="true" />}
            {working ? "Working…" : protectedRecord ? "Verify and delete" : "Delete record"}
          </button>
        </>
      }
    >
      <div className="stack">
        {protectedRecord && <p className="muted text-sm">This record is {SENSITIVITY[record.sensitivity_level].label.toLowerCase()}, so deleting it requires your device verification.</p>}
        <VerificationNotice stage={verification.stage} error={verification.error} />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

export default function AdminRecords() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState(null);
  const search = params.get("q") || "";
  const q = useDebounced(search.trim(), 350);
  const filters = {
    sensitivity: params.get("sensitivity") || "",
    category: params.get("category") || "",
    customer: params.get("customer") || "",
    unassigned: params.get("unassigned") || "",
    dir: params.get("dir") === "asc" ? "asc" : "desc",
    page: Number(params.get("page")) || 1,
    page_size: Number(params.get("page_size")) || 25,
  };
  const customer = useDebounced(filters.customer.trim(), 350);
  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };

  const categories = useAsync(() => recordsApi.categories(), []);
  const list = useAsync(
    () =>
      recordsApi.list({
        q: q || undefined,
        sensitivity: filters.sensitivity || undefined,
        category: filters.category || undefined,
        customer: customer || undefined,
        unassigned: filters.unassigned || undefined,
        dir: filters.dir,
        page: filters.page,
        page_size: filters.page_size,
      }),
    [q, customer, filters.sensitivity, filters.category, filters.unassigned, filters.dir, filters.page, filters.page_size],
  );
  const records = list.data?.records || [];
  const done = (message) => {
    toast.success(message);
    setDialog(null);
    list.reload({ quiet: true });
  };

  return (
    <div className="stack-lg">
      <PageHeader
        title="Records"
        subtitle="Record metadata and classification. Opening, editing or deleting a protected record’s contents requires your device verification."
        actions={
          <button className="btn btn-primary" onClick={() => setDialog({ type: "edit", record: null })}>
            <Plus size={16} aria-hidden="true" /> Create record
          </button>
        }
      />
      <Card flush>
        <div className="toolbar">
          <label className="search-input">
            <Search size={16} aria-hidden="true" />
            <input
              className="input"
              type="search"
              placeholder="Record name or customer ID (starts with)"
              aria-label="Search records"
              value={search}
              onChange={(event) => setFilter("q", event.target.value)}
            />
          </label>
          <input
            className="input"
            style={{ width: 160 }}
            placeholder="Exact customer ID"
            aria-label="Exact customer ID"
            value={filters.customer}
            onChange={(event) => setFilter("customer", event.target.value)}
          />
          <select className="select" aria-label="Classification" value={filters.sensitivity} onChange={(event) => setFilter("sensitivity", event.target.value)}>
            <option value="">All classifications</option>
            {SENSITIVITY_LEVELS.map((level) => (
              <option key={level} value={level}>
                {SENSITIVITY[level].label}
              </option>
            ))}
          </select>
          <select className="select" aria-label="Category" value={filters.category} onChange={(event) => setFilter("category", event.target.value)}>
            <option value="">All categories</option>
            {(categories.data?.categories || []).map((category) => (
              <option key={category}>{category}</option>
            ))}
          </select>
          <label className="row text-sm muted">
            <input type="checkbox" checked={filters.unassigned === "true"} onChange={(event) => setFilter("unassigned", event.target.checked ? "true" : "")} />
            No customer
          </label>
          <span className="toolbar-spacer" />
          <button className="btn btn-secondary btn-sm" onClick={() => setFilter("dir", filters.dir === "asc" ? "" : "asc")}>
            {filters.dir === "asc" ? <ArrowUpNarrowWide size={15} /> : <ArrowDownWideNarrow size={15} />}
            {filters.dir === "asc" ? "Oldest first" : "Newest first"}
          </button>
        </div>
        {list.error ? (
          <div className="card-body">
            <LoadError error={list.error} onRetry={list.reload} />
          </div>
        ) : !list.loading && !records.length ? (
          <EmptyState icon={Database} title="No records match these filters">
            Search matches the start of a record name or customer ID.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>Record</th>
                  <th>Customer</th>
                  <th>Category</th>
                  <th>Classification</th>
                  <th>Created</th>
                  <th className="actions">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.loading && !records.length ? (
                  <SkeletonRows columns={6} />
                ) : (
                  records.map((record) => (
                    <tr key={record.id}>
                      <td data-label="Record">
                        <div>
                          <Link className="table-link mono" to={`/records/${record.id}`}>
                            {record.record_name}
                          </Link>
                          <span className="cell-meta">#{record.id}</span>
                        </div>
                      </td>
                      <td data-label="Customer">
                        {record.customer_id ? <span className="mono">{record.customer_id}</span> : <span className="subtle">None</span>}
                      </td>
                      <td data-label="Category">{record.category}</td>
                      <td data-label="Classification">
                        <SensitivityBadge level={record.sensitivity_level} />
                      </td>
                      <td data-label="Created">{formatDate(record.created_at)}</td>
                      <td data-label="" className="actions">
                        <button className="icon-button" aria-label={`Edit ${record.record_name}`} onClick={() => setDialog({ type: "edit", record })}>
                          <Pencil size={15} />
                        </button>
                        <button className="icon-button" aria-label={`Delete ${record.record_name}`} onClick={() => setDialog({ type: "delete", record })}>
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
        {list.data && records.length > 0 && (
          <Pagination
            page={list.data.page}
            pageSize={list.data.page_size}
            total={list.data.total}
            capped={list.data.total_is_capped}
            pageRows={records.length}
            onPage={(page) => setFilter("page", String(page))}
            onPageSize={(size) => setFilter("page_size", String(size))}
          />
        )}
      </Card>

      {dialog?.type === "edit" && (
        <RecordEditor record={dialog.record} onClose={() => setDialog(null)} onSaved={done} />
      )}
      {dialog?.type === "delete" && (
        <DeleteRecord record={dialog.record} onClose={() => setDialog(null)} onDeleted={() => done("Record deleted.")} />
      )}
    </div>
  );
}
