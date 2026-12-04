import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ScrollText, Search } from "lucide-react";
import { useAsync, useDebounced } from "../hooks/useAsync";
import { adminApi } from "../services/api";
import { formatNumber } from "../lib/format";
import { actionLabel } from "../lib/labels";
import AuditTable from "../Components/AuditTable";
import { Card, EmptyState, LoadError, Loading, PageHeader, Pagination } from "../Components/ui";

const FILTER_KEYS = ["user", "record_id", "action", "decision", "verification", "from", "to"];

/** Converts a local calendar date to the ISO instant at its start (`to` is exclusive: next day). */
function dayBoundary(value, nextDay = false) {
  if (!value) return undefined;
  const date = new Date(`${value}T00:00:00`);
  if (nextDay) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

export default function AdminAudit() {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const filters = Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) || ""]));
  const user = useDebounced(filters.user.trim(), 300);
  const recordId = useDebounced(filters.record_id.trim(), 300);
  const recordIdValid = !recordId || /^\d+$/.test(recordId);
  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };

  const actions = useAsync(() => adminApi.auditActions(), []);
  const logs = useAsync(
    () =>
      recordIdValid
        ? adminApi.auditLogs({
            user: user || undefined,
            record_id: recordId || undefined,
            action: filters.action || undefined,
            decision: filters.decision || undefined,
            verification: filters.verification || undefined,
            from: dayBoundary(filters.from),
            to: dayBoundary(filters.to, true),
            page,
            page_size: 50,
          })
        : Promise.resolve(null),
    [user, recordId, filters.action, filters.decision, filters.verification, filters.from, filters.to, page],
  );
  const rows = logs.data?.logs || [];
  const filtered = FILTER_KEYS.some((key) => filters[key]);

  return (
    <div className="stack-lg">
      <PageHeader
        title="Audit log"
        subtitle="Append-only record of sign-ins, record access, approvals and administrative changes. Entries cannot be edited or deleted, and never contain record contents."
      />
      <Card flush>
        <div className="toolbar">
          <label className="search-input" style={{ maxWidth: 220 }}>
            <Search size={16} aria-hidden="true" />
            <input
              className="input"
              type="search"
              placeholder="Username"
              aria-label="Filter by actor or affected username (starts with)"
              value={filters.user}
              onChange={(event) => setFilter("user", event.target.value)}
            />
          </label>
          <input
            className="input"
            style={{ width: 120 }}
            inputMode="numeric"
            placeholder="Record ID"
            aria-label="Record ID"
            aria-invalid={!recordIdValid || undefined}
            value={filters.record_id}
            onChange={(event) => setFilter("record_id", event.target.value)}
          />
          <select className="select" aria-label="Event type" value={filters.action} onChange={(event) => setFilter("action", event.target.value)}>
            <option value="">All events</option>
            {(actions.data?.actions || []).map((item) => (
              <option key={item.action} value={item.action}>
                {actionLabel(item.action)} ({formatNumber(item.n)})
              </option>
            ))}
          </select>
          <select className="select" aria-label="Decision" value={filters.decision} onChange={(event) => setFilter("decision", event.target.value)}>
            <option value="">Any decision</option>
            <option value="granted">Granted</option>
            <option value="denied">Denied</option>
          </select>
          <select className="select" aria-label="Verification" value={filters.verification} onChange={(event) => setFilter("verification", event.target.value)}>
            <option value="">Any verification</option>
            <option value="verified">Verified</option>
            <option value="failed">Failed</option>
            <option value="expired">Expired</option>
            <option value="not_required">Not required</option>
          </select>
          <label className="row text-sm muted">
            From
            <input className="input" type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => setFilter("from", event.target.value)} />
          </label>
          <label className="row text-sm muted">
            To
            <input className="input" type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => setFilter("to", event.target.value)} />
          </label>
          {filtered && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setParams({}, { replace: true });
                setPage(1);
              }}
            >
              Clear
            </button>
          )}
        </div>
        {!recordIdValid ? (
          <div className="card-body">
            <p className="field-error">Record ID must be a number.</p>
          </div>
        ) : logs.error ? (
          <div className="card-body">
            <LoadError error={logs.error} onRetry={logs.reload} />
          </div>
        ) : logs.loading && !rows.length ? (
          <Loading />
        ) : !rows.length ? (
          <EmptyState icon={ScrollText} title={filtered ? "No events match these filters" : "No events recorded yet"} />
        ) : (
          <AuditTable logs={rows} />
        )}
        {logs.data && rows.length > 0 && (
          <Pagination
            page={logs.data.page}
            pageSize={logs.data.page_size}
            total={logs.data.total}
            capped={logs.data.total_is_capped}
            pageRows={rows.length}
            onPage={setPage}
          />
        )}
      </Card>
    </div>
  );
}
