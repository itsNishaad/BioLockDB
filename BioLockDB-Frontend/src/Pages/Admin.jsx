import { Link } from "react-router-dom";
import { ArrowRight, CircleSlash, Database, FileClock, Users } from "lucide-react";
import { useAsync } from "../hooks/useAsync";
import { adminApi } from "../services/api";
import { formatNumber } from "../lib/format";
import { SENSITIVITY, SENSITIVITY_LEVELS } from "../lib/labels";
import AuditTable from "../Components/AuditTable";
import { ActivityChart, BarList } from "../Components/Charts";
import { Card, KeyValue, LoadError, Loading, PageHeader, StatCard } from "../Components/ui";

export default function Admin() {
  const { data, error, loading, reload } = useAsync(() => adminApi.overview(), []);
  const header = (
    <PageHeader
      title="Overview"
      subtitle="Accounts, records, requests and audited access across BioLockDB."
      actions={
        <button className="btn btn-secondary" onClick={() => reload({ quiet: true })} disabled={loading}>
          Refresh
        </button>
      }
    />
  );
  if (loading && !data) return (<>{header}<Loading label="Loading overview…" /></>);
  if (error && !data) return (<>{header}<LoadError error={error} onRetry={reload} /></>);

  const { users, records, requests, events, activity, recent } = data;
  const recordTotal = SENSITIVITY_LEVELS.reduce((sum, level) => sum + (records[level] || 0), 0);
  const protectedTotal = (records.sensitive || 0) + (records.highly_sensitive || 0);
  const activityTotals = activity.reduce(
    (sum, day) => ({ granted: sum.granted + day.granted, denied: sum.denied + day.denied }),
    { granted: 0, denied: 0 },
  );

  return (
    <div className="stack-lg">
      {header}
      <div className="grid grid-4">
        <StatCard
          icon={Users}
          label="User accounts"
          value={users.total}
          meta={`${formatNumber(users.active)} active · ${formatNumber(users.disabled)} disabled · ${formatNumber(users.admins)} admin`}
        />
        <StatCard
          icon={Database}
          label="Records"
          value={recordTotal}
          meta={`${formatNumber(protectedTotal)} protected (${recordTotal ? (Math.floor((protectedTotal / recordTotal) * 1000) / 10).toFixed(1) : 0}%)`}
        />
        <StatCard
          icon={FileClock}
          label="Requests awaiting review"
          value={requests.pending || 0}
          meta={
            <Link to="/admin/requests">
              Review requests <ArrowRight size={12} />
            </Link>
          }
        />
        <StatCard
          icon={CircleSlash}
          label="Denied record access, 24 h"
          value={events.denied_access_24h}
          meta={`${formatNumber(events.denied_access_7d)} in the last 7 days`}
        />
      </div>

      <div className="grid grid-main-side">
        <Card
          title="Access decisions"
          subtitle={`All audited events, last 14 days · ${formatNumber(activityTotals.granted)} granted, ${formatNumber(activityTotals.denied)} denied`}
        >
          <ActivityChart data={activity} />
        </Card>
        <Card title="Records by classification" subtitle={`${formatNumber(recordTotal)} records`}>
          <BarList
            total={recordTotal}
            items={SENSITIVITY_LEVELS.map((level) => ({ label: SENSITIVITY[level].label, value: records[level] || 0 }))}
          />
        </Card>
      </div>

      <div className="grid grid-main-side">
        <Card
          title="Recent events"
          flush
          actions={
            <Link className="btn btn-ghost btn-sm" to="/admin/audit">
              Audit log <ArrowRight size={14} />
            </Link>
          }
        >
          <AuditTable logs={recent} compact empty="No events recorded yet." />
        </Card>
        <Card
          title="Security, last 7 days"
          actions={
            <Link className="btn btn-ghost btn-sm" to="/admin/security">
              Details <ArrowRight size={14} />
            </Link>
          }
        >
          <KeyValue
            items={[
              ["Verified protected reads", formatNumber(events.verified_reads_7d)],
              ["Failed device verifications", formatNumber(events.failed_verifications_7d)],
              ["Failed sign-ins (24 h)", formatNumber(events.failed_logins_24h)],
              ["Users signed in (30 days)", formatNumber(users.signed_in_30d)],
              ["Approved requests in effect", formatNumber(requests.approved || 0)],
            ]}
          />
        </Card>
      </div>
    </div>
  );
}
