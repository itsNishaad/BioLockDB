import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FileClock, Search } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useAsync, useDebounced } from "../hooks/useAsync";
import { accessApi } from "../services/api";
import { formatDateTime, formatRelative } from "../lib/format";
import { REQUEST_STATUS, actionLabel } from "../lib/labels";
import Modal from "../Components/Modal";
import { Field } from "../Components/forms";
import {
  Alert,
  Card,
  EmptyState,
  KeyValue,
  LoadError,
  Loading,
  PageHeader,
  Pagination,
  RequestStatusBadge,
  Segmented,
  SensitivityBadge,
  SkeletonRows,
} from "../Components/ui";

const DURATIONS = [
  [1, "1 hour"],
  [8, "8 hours"],
  [24, "24 hours"],
  [72, "3 days"],
  [168, "7 days"],
  [720, "30 days"],
];

function RequestDetail({ requestId, currentUserId, onClose, onDecided }) {
  const toast = useToast();
  const detail = useAsync(() => accessApi.request_detail(requestId), [requestId]);
  const [decision, setDecision] = useState(null);
  const [note, setNote] = useState("");
  const [hours, setHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = detail.data?.request;
  const highly = request?.sensitivity_level === "highly_sensitive";
  const ownRequest = request && String(request.user_id) === String(currentUserId);

  async function submit(event) {
    event.preventDefault();
    if (decision !== "approved" && !note.trim()) return setError("Add a short note explaining the decision.");
    setBusy(true);
    setError("");
    try {
      await accessApi.decide(requestId, {
        request_status: decision,
        decision_note: note.trim() || undefined,
        expires_in_hours: decision === "approved" ? hours : undefined,
      });
      toast.success(`Request ${REQUEST_STATUS[decision].label.toLowerCase()}.`);
      onDecided();
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Access request" description={request ? `#${request.id} · submitted ${formatDateTime(request.created_at)}` : undefined} onClose={onClose} busy={busy} wide>
      {detail.loading && !detail.data ? (
        <Loading />
      ) : detail.error ? (
        <LoadError error={detail.error} onRetry={detail.reload} />
      ) : (
        <div className="stack-lg">
          <section className="drawer-section">
            <KeyValue
              items={[
                ["Requested by", `${request.full_name || "Deleted user"} (@${request.username || request.user_id})`],
                [
                  "Record",
                  request.record_name ? (
                    <Link className="mono" to={`/records/${request.record_id}`}>
                      {request.record_name}
                    </Link>
                  ) : (
                    `#${request.record_id} (no longer exists)`
                  ),
                ],
                ["Classification", <SensitivityBadge level={request.sensitivity_level} />],
                ["Status", <RequestStatusBadge status={request.effective_status} />],
                ["Reason", request.request_reason],
                request.decided_at && ["Decided", `${formatDateTime(request.decided_at)} by ${request.decided_by_username || "an administrator"}`],
                request.decision_note && ["Decision note", request.decision_note],
                request.expires_at && ["Valid until", formatDateTime(request.expires_at)],
                request.consumed_at && ["Used", formatDateTime(request.consumed_at)],
              ]}
            />
          </section>

          {detail.data.previous.length > 0 && (
            <section className="drawer-section">
              <h3>Earlier requests for this record</h3>
              <ul className="list">
                {detail.data.previous.map((previous) => (
                  <li key={previous.id} className="list-item" style={{ paddingInline: 0 }}>
                    <div className="list-item-main">
                      <span className="cell-primary">{formatDateTime(previous.created_at)}</span>
                      <span className="cell-meta cell-clamp">{previous.decision_note || previous.request_reason}</span>
                    </div>
                    <RequestStatusBadge status={previous.effective_status} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {detail.data.history.length > 0 && (
            <section className="drawer-section">
              <h3>History</h3>
              <ul className="list">
                {detail.data.history.map((entry) => (
                  <li key={entry.id} className="list-item" style={{ paddingInline: 0 }}>
                    <div className="list-item-main">
                      <span className="cell-primary">{actionLabel(entry.action)}</span>
                      <span className="cell-meta">{entry.actor_username ? `by ${entry.actor_username}` : ""}</span>
                    </div>
                    <span className="subtle">{formatDateTime(entry.created_at)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(request.effective_status === "pending" || request.effective_status === "approved") && (
            <section className="drawer-section">
              <h3>Decision</h3>
              {ownRequest ? (
                <Alert tone="info">You cannot decide your own request.</Alert>
              ) : !decision ? (
                <div className="row">
                  {request.effective_status === "pending" ? (
                    <>
                      <button className="btn btn-primary" onClick={() => { setDecision("approved"); setHours(24); }}>
                        Approve
                      </button>
                      <button className="btn btn-danger" onClick={() => setDecision("rejected")}>
                        Reject
                      </button>
                    </>
                  ) : (
                    <button className="btn btn-danger" onClick={() => setDecision("revoked")}>
                      Revoke approval
                    </button>
                  )}
                </div>
              ) : (
                <form className="form" onSubmit={submit}>
                  {decision === "approved" && (
                    <Field
                      as="select"
                      label="Approval valid for"
                      value={hours}
                      onChange={(event) => setHours(Number(event.target.value))}
                      hint={
                        highly
                          ? "Highly sensitive approvals are single-use and last at most 24 hours."
                          : "The user can open the record, with device verification each time, until the approval expires."
                      }
                    >
                      {DURATIONS.filter(([value]) => !highly || value <= 24).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </Field>
                  )}
                  <Field
                    as="textarea"
                    rows={3}
                    label="Note to the requester"
                    optional={decision === "approved"}
                    maxLength={1000}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    autoFocus
                  />
                  {error && <Alert tone="danger">{error}</Alert>}
                  <div className="form-actions">
                    <button type="button" className="btn btn-secondary" onClick={() => { setDecision(null); setError(""); }} disabled={busy}>
                      Back
                    </button>
                    <button className={`btn ${decision === "approved" ? "btn-primary" : "btn-danger-solid"}`} disabled={busy}>
                      {busy ? "Saving…" : decision === "approved" ? "Approve request" : decision === "rejected" ? "Reject request" : "Revoke approval"}
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}

const TABS = ["pending", "approved", "rejected", "expired", "used", "revoked", "cancelled"];

export default function AdminRequests() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState("pending");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim(), 300);
  const list = useAsync(
    () => accessApi.requests({ status: status || undefined, q: q || undefined, page, page_size: 25 }),
    [status, q, page],
  );
  const summary = list.data?.summary || {};
  const rows = list.data?.requests || [];
  const selected = params.get("id");
  const select = (id) => setParams(id ? { id: String(id) } : {}, { replace: !id });

  return (
    <div className="stack-lg">
      <PageHeader
        title="Access requests"
        subtitle="Approve, reject or revoke access to sensitive records. Approved users still verify on their own device for every read."
      />
      <Card flush>
        <div className="toolbar">
          <Segmented
            label="Filter by status"
            value={status}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            options={[
              ...TABS.map((value) => ({ value, label: REQUEST_STATUS[value].label, count: summary[value] || 0 })),
              { value: "", label: "All" },
            ]}
          />
          <label className="search-input">
            <Search size={16} aria-hidden="true" />
            <input
              className="input"
              type="search"
              placeholder="Username or record name"
              aria-label="Search requests by username or record name prefix"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
        </div>
        {list.error ? (
          <div className="card-body">
            <LoadError error={list.error} onRetry={list.reload} />
          </div>
        ) : !list.loading && !rows.length ? (
          <EmptyState icon={FileClock} title={status === "pending" ? "No requests waiting for review" : "No requests match these filters"} />
        ) : (
          <div className="table-wrap">
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>Requester</th>
                  <th>Record</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Submitted</th>
                  <th className="actions">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.loading && !rows.length ? (
                  <SkeletonRows columns={6} />
                ) : (
                  rows.map((request) => (
                    <tr key={request.id} className={String(request.id) === selected ? "is-selected" : ""}>
                      <td data-label="Requester">
                        <div>
                          <span className="cell-primary">{request.full_name || "Deleted user"}</span>
                          <span className="cell-meta">@{request.username}</span>
                        </div>
                      </td>
                      <td data-label="Record">
                        <div>
                          <span className="mono cell-primary">{request.record_name || `#${request.record_id}`}</span>
                          <span className="cell-meta">
                            <SensitivityBadge level={request.sensitivity_level} />
                          </span>
                        </div>
                      </td>
                      <td data-label="Reason">
                        <span className="cell-clamp">{request.request_reason}</span>
                      </td>
                      <td data-label="Status">
                        <RequestStatusBadge status={request.effective_status} />
                      </td>
                      <td data-label="Submitted" title={formatDateTime(request.created_at)}>
                        {formatRelative(request.created_at)}
                      </td>
                      <td data-label="" className="actions">
                        <button className={`btn btn-sm ${request.effective_status === "pending" ? "btn-primary" : "btn-ghost"}`} onClick={() => select(request.id)}>
                          {request.effective_status === "pending" ? "Review" : "Details"}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
        {list.data && rows.length > 0 && (
          <Pagination page={list.data.page} pageSize={list.data.page_size} total={list.data.total} onPage={setPage} />
        )}
      </Card>
      {selected && (
        <RequestDetail
          key={selected}
          requestId={selected}
          currentUserId={user.id}
          onClose={() => select(null)}
          onDecided={() => {
            select(null);
            list.reload({ quiet: true });
          }}
        />
      )}
    </div>
  );
}
