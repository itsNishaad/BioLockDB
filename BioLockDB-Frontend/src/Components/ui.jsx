import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, OctagonAlert } from "lucide-react";
import { ACCESS_STATE, REQUEST_STATUS, SENSITIVITY, VERIFICATION } from "../lib/labels";
import { formatNumber } from "../lib/format";

export function PageHeader({ title, subtitle, actions, back }) {
  return (
    <header className="page-header">
      <div>
        {back}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Card({ title, subtitle, actions, children, footer, flush = false, className = "" }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-header">
          <div>
            {title && <h2 className="card-title">{title}</h2>}
            {subtitle && <p className="card-subtitle">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className={`card-body${flush ? " flush" : ""}`}>{children}</div>
      {footer && <footer className="card-footer">{footer}</footer>}
    </section>
  );
}

export function StatCard({ label, value, meta, icon: Icon, loading = false }) {
  return (
    <div className="stat">
      <span className="stat-label">
        {Icon && <Icon size={15} aria-hidden="true" />}
        {label}
      </span>
      {loading ? (
        <span className="skeleton" style={{ height: 30, width: "50%" }} />
      ) : (
        <span className="stat-value">{typeof value === "number" ? formatNumber(value) : value ?? "—"}</span>
      )}
      {meta && <span className="stat-meta">{meta}</span>}
    </div>
  );
}

export function Badge({ tone = "neutral", children, icon: Icon, title }) {
  return (
    <span className={`badge${tone && tone !== "neutral" ? ` badge--${tone}` : ""}`} title={title}>
      {Icon && <Icon size={12} aria-hidden="true" />}
      {children}
    </span>
  );
}

const fromMap = (map, key) => map[key] || { label: key ? String(key).replace(/_/g, " ") : "—", tone: "neutral" };

export const SensitivityBadge = ({ level }) => {
  const item = fromMap(SENSITIVITY, level);
  return (
    <Badge tone={item.tone} title={item.description}>
      {item.label}
    </Badge>
  );
};
export const AccessStateBadge = ({ state }) => {
  const item = fromMap(ACCESS_STATE, state);
  return <Badge tone={item.tone}>{item.label}</Badge>;
};
export const RequestStatusBadge = ({ status }) => {
  const item = fromMap(REQUEST_STATUS, status);
  return <Badge tone={item.tone}>{item.label}</Badge>;
};
export const DecisionBadge = ({ decision }) =>
  decision === "granted" ? (
    <Badge tone="success">Granted</Badge>
  ) : decision === "denied" ? (
    <Badge tone="danger">Denied</Badge>
  ) : (
    <Badge>—</Badge>
  );
export const VerificationBadge = ({ status }) => {
  if (!status || status === "not_required") return <span className="subtle">Not required</span>;
  const item = fromMap(VERIFICATION, status);
  return <Badge tone={item.tone}>{item.label}</Badge>;
};

const ALERT_ICONS = { info: Info, success: CheckCircle2, warning: AlertTriangle, danger: OctagonAlert };
export function Alert({ tone = "info", title, children, action }) {
  const Icon = ALERT_ICONS[tone];
  return (
    <div className={`alert alert--${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={18} aria-hidden="true" />
      <div style={{ flex: 1 }}>
        {title && <strong className="alert-title">{title}</strong>}
        {children}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon: Icon = Info, title, children, action }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon size={20} aria-hidden="true" />
      </span>
      <p className="empty-title">{title}</p>
      {children && <p className="empty-text">{children}</p>}
      {action}
    </div>
  );
}

export function Loading({ label = "Loading…" }) {
  return (
    <div className="loading" role="status">
      <Loader2 size={18} className="spin" aria-hidden="true" />
      {label}
    </div>
  );
}

/** Error panel for a failed load, with a retry button. */
export function LoadError({ error, onRetry }) {
  return (
    <Alert
      tone="danger"
      title="This information could not be loaded"
      action={
        onRetry && (
          <button className="btn btn-secondary btn-sm" onClick={() => onRetry()}>
            Retry
          </button>
        )
      }
    >
      {error?.message || "Something went wrong."}
    </Alert>
  );
}

export function SkeletonRows({ rows = 5, columns = 4 }) {
  return Array.from({ length: rows }, (_, row) => (
    <tr key={row} aria-hidden="true">
      {Array.from({ length: columns }, (_, column) => (
        <td key={column}>
          <span className="skeleton" style={{ height: 14, width: column === 0 ? "70%" : "50%" }} />
        </td>
      ))}
    </tr>
  ));
}

export function Pagination({ page, pageSize, total, capped = false, pageRows, onPage, onPageSize, sizes = [25, 50, 100] }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = capped ? page * pageSize : Math.min(page * pageSize, total);
  return (
    <div className="pagination">
      <span>
        {total === 0
          ? "No results"
          : `${formatNumber(first)}–${formatNumber(last)} of ${capped ? "more than " : ""}${formatNumber(total)}`}
      </span>
      <div className="pagination-controls">
        {onPageSize && (
          <label className="row text-sm">
            <span className="muted">Rows</span>
            <select
              className="select"
              value={pageSize}
              onChange={(event) => onPageSize(Number(event.target.value))}
              aria-label="Rows per page"
            >
              {sizes.map((size) => (
                <option key={size}>{size}</option>
              ))}
            </select>
          </label>
        )}
        <button
          className="btn btn-secondary btn-sm"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft size={15} />
        </button>
        <span className="text-sm muted">
          Page {formatNumber(page)}
          {!capped && ` of ${formatNumber(pages)}`}
        </span>
        <button
          className="btn btn-secondary btn-sm"
          disabled={capped ? (pageRows ?? pageSize) < pageSize : page >= pages}
          onClick={() => onPage(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}

/** Segmented filter, e.g. request status tabs, with optional counts. */
export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count != null && <span className="count">{formatNumber(option.count)}</span>}
        </button>
      ))}
    </div>
  );
}

export function KeyValue({ items }) {
  return (
    <dl className="kv">
      {items
        .filter(Boolean)
        .map(([label, value], index) => (
          <div key={typeof label === "string" ? label : index} style={{ display: "contents" }}>
            <dt>{label}</dt>
            <dd>{value ?? "—"}</dd>
          </div>
        ))}
    </dl>
  );
}
