import { Link } from "react-router-dom";
import { CircleSlash, Fingerprint, KeyRound, LogIn, ShieldCheck } from "lucide-react";
import { useAsync } from "../hooks/useAsync";
import { adminApi } from "../services/api";
import { formatDateTime, formatNumber, formatRelative } from "../lib/format";
import { actionLabel } from "../lib/labels";
import AuditTable from "../Components/AuditTable";
import { Card, KeyValue, LoadError, Loading, PageHeader, StatCard } from "../Components/ui";

/**
 * Security monitoring built only from recorded events. "Repeated denials" uses a fixed,
 * documented threshold (see backend routes/admin.js); there are no inferred risk scores.
 */
export default function AdminSecurity() {
  const { data, error, loading, reload } = useAsync(() => adminApi.security(), []);
  const header = (
    <PageHeader
      title="Security monitoring"
      subtitle="Sign-in failures, denied access, device verification and privileged changes, counted from the audit log."
      actions={
        <button className="btn btn-secondary" onClick={() => reload({ quiet: true })} disabled={loading}>
          Refresh
        </button>
      }
    />
  );
  if (loading && !data) return (<>{header}<Loading /></>);
  if (error && !data) return (<>{header}<LoadError error={error} onRetry={reload} /></>);

  const { summary, repeated_denials: repeated, failed_logins_by_account: failedLogins, authenticator_activity, privileged_changes } = data;

  return (
    <div className="stack-lg">
      {header}
      <div className="grid grid-4">
        <StatCard icon={LogIn} label="Failed sign-ins, 24 h" value={summary.failed_logins_24h} meta={`${formatNumber(summary.failed_logins_7d)} in 7 days · ${formatNumber(summary.unknown_account_logins_7d)} for unknown accounts`} />
        <StatCard icon={CircleSlash} label="Denied record access, 7 days" value={summary.denied_access_7d} meta={`${formatNumber(summary.failed_reauth_7d)} failed password confirmations`} />
        <StatCard icon={Fingerprint} label="Failed device verifications, 7 days" value={summary.failed_verifications_7d} meta={`${formatNumber(summary.authenticator_changes_7d)} authenticator changes`} />
        <StatCard icon={ShieldCheck} label="Privileged changes, 7 days" value={summary.privileged_changes_7d} meta="Role, status and classification changes" />
      </div>

      <div className="grid grid-main-side">
        <Card
          title="Accounts with repeated denials"
          subtitle={`${repeated.threshold} or more denied events in the last ${repeated.window_hours} hours`}
          flush
        >
          {repeated.accounts.length ? (
            <div className="table-wrap">
              <table className="table table--stack">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th className="num">Denials</th>
                    <th>Event types</th>
                    <th>Most recent</th>
                  </tr>
                </thead>
                <tbody>
                  {repeated.accounts.map((account) => (
                    <tr key={account.user_id}>
                      <td data-label="Account">
                        <div>
                          <Link className="table-link" to={`/admin/audit?user=${encodeURIComponent(account.username)}&decision=denied`}>
                            {account.full_name}
                          </Link>
                          <span className="cell-meta">@{account.username}</span>
                        </div>
                      </td>
                      <td data-label="Denials" className="num">
                        {formatNumber(account.denials)}
                      </td>
                      <td data-label="Event types">{account.actions.map(actionLabel).join(", ")}</td>
                      <td data-label="Most recent" title={formatDateTime(account.last_at)}>
                        {formatRelative(account.last_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted text-sm" style={{ padding: "16px 20px" }}>
              No account reached the threshold in this window.
            </p>
          )}
        </Card>

        <Card title="Device authorizations, 7 days" subtitle="Single-use authorizations issued after device verification">
          <KeyValue
            items={[
              ["Issued", formatNumber(summary.issued_7d)],
              ["Used", formatNumber(summary.used_7d)],
              ["Expired unused", formatNumber(summary.expired_unused_7d)],
              ["Currently valid", formatNumber(summary.outstanding)],
            ]}
          />
        </Card>
      </div>

      <div className="grid grid-2">
        <Card title="Failed sign-ins by account" subtitle="Last 7 days" flush>
          {failedLogins.length ? (
            <ul className="list">
              {failedLogins.map((row) => (
                <li className="list-item" key={row.user_id ?? "unknown"}>
                  <span className="list-icon list-icon--warning">
                    <KeyRound size={16} aria-hidden="true" />
                  </span>
                  <div className="list-item-main">
                    <span className="cell-primary">{row.username ? `@${row.username}` : "Unknown or mistyped accounts"}</span>
                    <span className="cell-meta">Last attempt {formatRelative(row.last_at)}</span>
                  </div>
                  <strong>{formatNumber(row.attempts)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted text-sm" style={{ padding: "16px 20px" }}>
              No failed sign-ins in the last 7 days.
            </p>
          )}
        </Card>
        <Card title="Authenticator and verification events" flush>
          <AuditTable logs={authenticator_activity} showRecord={false} compact empty="No authenticator events yet." />
        </Card>
      </div>

      <Card title="Privileged changes" subtitle="Role, status, classification, deletion and customer-assignment changes" flush>
        <AuditTable logs={privileged_changes} compact empty="No privileged changes recorded." />
      </Card>
    </div>
  );
}
