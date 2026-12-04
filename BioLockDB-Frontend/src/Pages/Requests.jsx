import { useState } from "react";
import { Link } from "react-router-dom";
import { FileClock } from "lucide-react";
import { useAsync } from "../hooks/useAsync";
import { useToast } from "../context/ToastContext";
import { accessApi } from "../services/api";
import { formatDateTime, formatRelative } from "../lib/format";
import { ConfirmDialog } from "../Components/Modal";
import {
  Card,
  EmptyState,
  LoadError,
  PageHeader,
  Pagination,
  RequestStatusBadge,
  Segmented,
  SensitivityBadge,
  SkeletonRows,
} from "../Components/ui";

const TABS = [
  ["", "All"],
  ["pending", "Pending"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["expired", "Expired"],
  ["used", "Used"],
  ["revoked", "Revoked"],
  ["cancelled", "Cancelled"],
];

export default function Requests() {
  const toast = useToast();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [cancelling, setCancelling] = useState(null);
  const [busy, setBusy] = useState(false);
  const list = useAsync(() => accessApi.requests({ status: status || undefined, page, page_size: 25 }), [status, page]);
  const summary = list.data?.summary || {};
  const total = Object.values(summary).reduce((sum, n) => sum + n, 0);
  const rows = list.data?.requests || [];

  async function cancel() {
    setBusy(true);
    try {
      await accessApi.cancel(cancelling.id);
      toast.success("Request cancelled.");
      setCancelling(null);
      list.reload({ quiet: true });
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-lg">
      <PageHeader
        title="Access requests"
        subtitle="Requests you have made for sensitive records. Approved access still needs device verification for each read."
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
            options={TABS.filter(([value]) => !value || summary[value] || value === status).map(([value, label]) => ({
              value,
              label,
              count: value ? summary[value] || 0 : total,
            }))}
          />
        </div>
        {list.error ? (
          <div className="card-body">
            <LoadError error={list.error} onRetry={list.reload} />
          </div>
        ) : !list.loading && !rows.length ? (
          <EmptyState
            icon={FileClock}
            title={status ? "No requests with this status" : "No access requests yet"}
            action={
              !status && (
                <Link className="btn btn-secondary btn-sm" to="/records?state=approval_required">
                  Find records that need approval
                </Link>
              )
            }
          >
            {!status && "Open a sensitive record and choose Request access to ask an administrator for approval."}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>Record</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Submitted</th>
                  <th>Decision</th>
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
                    <tr key={request.id}>
                      <td data-label="Record">
                        <div>
                          <Link className="table-link mono" to={`/records/${request.record_id}`}>
                            {request.record_name || `Record #${request.record_id}`}
                          </Link>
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
                      <td data-label="Decision">
                        <div>
                          {request.decided_at ? (
                            <span className="cell-primary">{formatDateTime(request.decided_at)}</span>
                          ) : (
                            <span className="subtle">—</span>
                          )}
                          {request.effective_status === "approved" && request.expires_at && (
                            <span className="cell-meta">Valid until {formatDateTime(request.expires_at)}</span>
                          )}
                          {request.decision_note && <span className="cell-meta cell-clamp">“{request.decision_note}”</span>}
                        </div>
                      </td>
                      <td data-label="" className="actions">
                        {request.effective_status === "pending" && (
                          <button className="btn btn-ghost btn-sm" onClick={() => setCancelling(request)}>
                            Cancel
                          </button>
                        )}
                        {request.effective_status === "approved" && (
                          <Link className="btn btn-secondary btn-sm" to={`/records/${request.record_id}`}>
                            Verify & open
                          </Link>
                        )}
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
      {cancelling && (
        <ConfirmDialog
          title="Cancel this request?"
          description={`Your request for ${cancelling.record_name} will be withdrawn.`}
          confirmLabel="Cancel request"
          tone="danger"
          busy={busy}
          onConfirm={cancel}
          onClose={() => setCancelling(null)}
        />
      )}
    </div>
  );
}
