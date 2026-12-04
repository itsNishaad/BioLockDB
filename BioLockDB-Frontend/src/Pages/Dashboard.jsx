import { Link } from "react-router-dom";
import { ArrowRight, BookOpenCheck, Database, FileClock, Fingerprint, KeyRound, LockKeyhole } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useAsync } from "../hooks/useAsync";
import { dashboardApi } from "../services/api";
import { formatDateTime, formatNumber, formatRelative, greeting } from "../lib/format";
import ActivityList from "../Components/ActivityList";
import { Alert, Card, EmptyState, LoadError, Loading, PageHeader, SensitivityBadge, StatCard } from "../Components/ui";

export default function Dashboard() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useAsync(() => dashboardApi.summary(), []);

  const header = (
    <PageHeader
      title={`${greeting()}, ${user.full_name.split(" ")[0]}`}
      subtitle="Records assigned to your account, your access requests and your recent activity."
      actions={
        <Link className="btn btn-primary" to="/records">
          <Database size={16} aria-hidden="true" />
          Explore records
        </Link>
      }
    />
  );
  if (loading && !data) return (<>{header}<Loading /></>);
  if (error && !data) return (<>{header}<LoadError error={error} onRetry={reload} /></>);

  const { records, requests, ready_to_verify: ready, authenticators, recently_accessed: recent, activity, reads_this_month: month } = data;
  const protectedCount = records.sensitive + records.highly_sensitive;

  return (
    <div className="stack-lg">
      {header}

      {authenticators.n === 0 && protectedCount > 0 && (
        <Alert
          tone="warning"
          title="Register a device to open protected records"
          action={
            <Link className="btn btn-secondary btn-sm" to="/security">
              Set up a passkey
            </Link>
          }
        >
          {formatNumber(protectedCount)} of your records are sensitive. Opening them requires a fresh check on a passkey or
          security key registered to your account.
        </Alert>
      )}

      {records.total === 0 ? (
        <Card>
          <EmptyState icon={Database} title="No records assigned yet">
            An administrator links customer accounts to your user. Their records will appear here once assigned.
          </EmptyState>
        </Card>
      ) : (
        <div className="grid grid-4">
          <StatCard
            icon={Database}
            label="Records in your scope"
            value={records.total}
            meta={`${formatNumber(records.customers)} customer account${records.customers === 1 ? "" : "s"}`}
          />
          <StatCard
            icon={LockKeyhole}
            label="Protected records"
            value={protectedCount}
            meta={`${formatNumber(records.sensitive)} sensitive · ${formatNumber(records.highly_sensitive)} highly sensitive`}
          />
          <StatCard
            icon={FileClock}
            label="Requests awaiting review"
            value={requests.pending || 0}
            meta={`${formatNumber(ready.length)} approval${ready.length === 1 ? "" : "s"} ready to use`}
          />
          <StatCard
            icon={BookOpenCheck}
            label="Records opened this month"
            value={month.granted}
            meta={`${formatNumber(month.denied)} denied attempt${month.denied === 1 ? "" : "s"}`}
          />
        </div>
      )}

      <div className="grid grid-main-side">
        <div className="stack-lg">
          <Card
            title="Ready to open"
            subtitle="Approved requests you can use now with device verification"
            flush
            actions={
              <Link className="btn btn-ghost btn-sm" to="/dashboard/requests">
                All requests <ArrowRight size={14} />
              </Link>
            }
          >
            {ready.length ? (
              <ul className="list">
                {ready.map((item) => (
                  <li className="list-item" key={item.record_id}>
                    <span className="list-icon list-icon--success">
                      <Fingerprint size={16} aria-hidden="true" />
                    </span>
                    <div className="list-item-main">
                      <Link className="table-link mono" to={`/records/${item.record_id}`}>
                        {item.record_name}
                      </Link>
                      <span className="cell-meta">
                        {item.expires_at ? `Approval valid until ${formatDateTime(item.expires_at)}` : "Approval has no expiry"}
                        {item.sensitivity_level === "highly_sensitive" ? " · single use" : ""}
                      </span>
                    </div>
                    <SensitivityBadge level={item.sensitivity_level} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted text-sm" style={{ padding: "16px 20px" }}>
                No approved requests right now. Request access from a protected record’s page.
              </p>
            )}
          </Card>

          <Card title="Recently opened" subtitle="Records you opened most recently" flush>
            {recent.length ? (
              <div className="table-wrap">
                <table className="table table--stack">
                  <thead>
                    <tr>
                      <th>Record</th>
                      <th>Category</th>
                      <th>Classification</th>
                      <th>Opened</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((item) => (
                      <tr key={item.record_id}>
                        <td data-label="Record">
                          <Link className="table-link mono" to={`/records/${item.record_id}`}>
                            {item.record_name}
                          </Link>
                        </td>
                        <td data-label="Category">{item.category}</td>
                        <td data-label="Classification">
                          <SensitivityBadge level={item.sensitivity_level} />
                        </td>
                        <td data-label="Opened" title={formatDateTime(item.created_at)}>
                          {formatRelative(item.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted text-sm" style={{ padding: "16px 20px" }}>
                You have not opened any records yet.
              </p>
            )}
          </Card>
        </div>

        <div className="stack-lg">
          <Card
            title="Device security"
            actions={
              <Link className="btn btn-ghost btn-sm" to="/security">
                Manage
              </Link>
            }
          >
            <div className="row">
              <span className={`list-icon${authenticators.n ? " list-icon--success" : " list-icon--warning"}`}>
                <KeyRound size={16} aria-hidden="true" />
              </span>
              <div>
                <span className="cell-primary">
                  {authenticators.n
                    ? `${authenticators.n} authenticator${authenticators.n === 1 ? "" : "s"} registered`
                    : "No authenticator registered"}
                </span>
                <span className="cell-meta">
                  {authenticators.last_used_at
                    ? `Last used ${formatRelative(authenticators.last_used_at)}`
                    : authenticators.n
                      ? "No recorded use yet"
                      : "Needed for sensitive records"}
                </span>
              </div>
            </div>
          </Card>

          <Card
            title="Recent activity"
            flush
            actions={
              <Link className="btn btn-ghost btn-sm" to="/dashboard/history">
                History <ArrowRight size={14} />
              </Link>
            }
          >
            <ActivityList events={activity} />
          </Card>
        </div>
      </div>
    </div>
  );
}
