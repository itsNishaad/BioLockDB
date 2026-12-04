import { useState } from "react";
import { Link } from "react-router-dom";
import { History as HistoryIcon } from "lucide-react";
import { useAsync } from "../hooks/useAsync";
import { accessApi } from "../services/api";
import { formatDateTime } from "../lib/format";
import { actionLabel, describeDetails } from "../lib/labels";
import {
  Card,
  DecisionBadge,
  EmptyState,
  LoadError,
  PageHeader,
  Pagination,
  Segmented,
  SkeletonRows,
  VerificationBadge,
} from "../Components/ui";

/** The signed-in user's own audit trail, including actions administrators took on their account. */
export default function History() {
  const [decision, setDecision] = useState("");
  const [page, setPage] = useState(1);
  const list = useAsync(() => accessApi.history({ decision: decision || undefined, page, page_size: 25 }), [decision, page]);
  const logs = list.data?.logs || [];

  return (
    <div className="stack-lg">
      <PageHeader
        title="Access history"
        subtitle="Every attempt to open a record from your account, plus security events such as sign-ins and authenticator changes."
      />
      <Card flush>
        <div className="toolbar">
          <Segmented
            label="Filter by decision"
            value={decision}
            onChange={(value) => {
              setDecision(value);
              setPage(1);
            }}
            options={[
              { value: "", label: "All events" },
              { value: "granted", label: "Granted" },
              { value: "denied", label: "Denied" },
            ]}
          />
        </div>
        {list.error ? (
          <div className="card-body">
            <LoadError error={list.error} onRetry={list.reload} />
          </div>
        ) : !list.loading && !logs.length ? (
          <EmptyState icon={HistoryIcon} title="No events recorded">
            {decision ? "Nothing matches this filter." : "Your account activity will appear here."}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Record</th>
                  <th>Decision</th>
                  <th>Verification</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {list.loading && !logs.length ? (
                  <SkeletonRows columns={5} />
                ) : (
                  logs.map((log) => {
                    const detail = log.rejection_reason || describeDetails(log);
                    return (
                      <tr key={log.id}>
                        <td data-label="Event">
                          <div>
                            <span className="cell-primary">{actionLabel(log.action)}</span>
                            {log.by_other && log.actor_username && <span className="cell-meta">By {log.actor_username}</span>}
                            {detail && <span className="cell-meta cell-clamp">{detail}</span>}
                          </div>
                        </td>
                        <td data-label="Record">
                          {log.record_id ? (
                            log.record_name ? (
                              <Link className="table-link mono" to={`/records/${log.record_id}`}>
                                {log.record_name}
                              </Link>
                            ) : (
                              <span className="subtle">#{log.record_id} (not available)</span>
                            )
                          ) : (
                            <span className="subtle">—</span>
                          )}
                        </td>
                        <td data-label="Decision">
                          <DecisionBadge decision={log.access_decision} />
                        </td>
                        <td data-label="Verification">
                          <VerificationBadge status={log.verification_status} />
                        </td>
                        <td data-label="Time">{formatDateTime(log.created_at)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
        {list.data && logs.length > 0 && (
          <Pagination
            page={list.data.page}
            pageSize={list.data.page_size}
            total={list.data.total}
            capped={list.data.total_is_capped}
            pageRows={logs.length}
            onPage={setPage}
          />
        )}
      </Card>
    </div>
  );
}
