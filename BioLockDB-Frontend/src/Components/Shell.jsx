import { useEffect, useRef, useState } from "react";
import { Bell, Menu, Search, X } from "lucide-react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useDebounced } from "../hooks/useAsync";
import { accessApi, recordsApi } from "../services/api";
import { formatRelative } from "../lib/format";
import { REQUEST_STATUS } from "../lib/labels";
import ErrorBoundary from "./ErrorBoundary";
import Sidebar from "./Sidebar";
import ThemeToggle from "./ThemeToggle";
import { SensitivityBadge } from "./ui";

/** Closes a popover on outside click or Escape. */
function useDismiss(open, onClose) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => {
      if (ref.current && !ref.current.contains(event.target)) onClose();
    };
    const onKey = (event) => event.key === "Escape" && onClose();
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  return ref;
}

function RecordSearch({ searchBase }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  // `query` records which search the results belong to; while it differs from the current
  // text, the results are still loading.
  const [state, setState] = useState({ query: "", results: [], error: "" });
  const debounced = useDebounced(query.trim(), 250);
  const ref = useDismiss(open, () => setOpen(false));

  useEffect(() => {
    if (debounced.length < 2) return undefined;
    let active = true;
    recordsApi
      .list({ q: debounced, page_size: 6 })
      .then((data) => active && setState({ query: debounced, results: data.records, error: "" }))
      .catch((error) => active && setState({ query: debounced, results: [], error: error.message }));
    return () => {
      active = false;
    };
  }, [debounced]);

  const show = open && debounced.length >= 2;
  return (
    <div className="topbar-search" ref={ref}>
      <form
        role="search"
        className="search-input"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.trim()) {
            setOpen(false);
            navigate(`${searchBase}?q=${encodeURIComponent(query.trim())}`);
          }
        }}
      >
        <Search size={16} aria-hidden="true" />
        <input
          className="input"
          placeholder="Search by record name or customer ID"
          aria-label="Search records by record name or customer ID prefix"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
        />
      </form>
      {show && (
        <div className="popover" role="region" aria-live="polite" aria-label="Search results">
          <div className="popover-header">Records matching “{debounced}”</div>
          <div className="popover-list">
            {state.query !== debounced ? (
              <p className="popover-item muted">Searching…</p>
            ) : state.error ? (
              <p className="popover-item muted">{state.error}</p>
            ) : state.results.length ? (
              state.results.map((record) => (
                <Link
                  key={record.id}
                  className="popover-item"
                  to={`/records/${record.id}`}
                  onClick={() => {
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  <span className="row" style={{ justifyContent: "space-between" }}>
                    <strong className="mono">{record.record_name}</strong>
                    <SensitivityBadge level={record.sensitivity_level} />
                  </span>
                  <span className="subtle">
                    {record.category}
                    {record.customer_id ? ` · ${record.customer_id}` : ""}
                  </span>
                </Link>
              ))
            ) : (
              <p className="popover-item muted">No records start with “{debounced}”.</p>
            )}
          </div>
          <button
            className="popover-footer"
            onClick={() => {
              setOpen(false);
              navigate(`${searchBase}?q=${encodeURIComponent(debounced)}`);
            }}
          >
            See all results
          </button>
        </div>
      )}
    </div>
  );
}

function Notifications({ isAdmin, pendingCount }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ items: [], loading: false, error: "" });
  const ref = useDismiss(open, () => setOpen(false));
  const target = isAdmin ? "/admin/requests" : "/dashboard/requests";

  async function toggle() {
    if (open) return setOpen(false);
    setOpen(true);
    setState({ items: [], loading: true, error: "" });
    try {
      const data = await accessApi.requests(isAdmin ? { status: "pending", page_size: 8 } : { page_size: 8 });
      setState({ items: data.requests, loading: false, error: "" });
    } catch (error) {
      setState({ items: [], loading: false, error: error.message });
    }
  }

  return (
    <div className="popover-anchor" ref={ref}>
      <button
        className="icon-button"
        aria-label={isAdmin && pendingCount ? `Notifications, ${pendingCount} pending requests` : "Notifications"}
        aria-expanded={open}
        onClick={toggle}
      >
        <Bell size={17} />
        {isAdmin && pendingCount > 0 && <span className="dot" aria-hidden="true" />}
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="Notifications">
          <div className="popover-header">{isAdmin ? "Requests awaiting review" : "Your recent requests"}</div>
          <div className="popover-list">
            {state.loading ? (
              <p className="popover-item muted">Loading…</p>
            ) : state.error ? (
              <p className="popover-item muted">{state.error}</p>
            ) : state.items.length ? (
              state.items.map((request) => (
                <Link
                  key={request.id}
                  className="popover-item"
                  to={isAdmin ? `/admin/requests?id=${request.id}` : `/records/${request.record_id}`}
                  onClick={() => setOpen(false)}
                >
                  <strong>
                    {isAdmin
                      ? `${request.full_name || request.username} requested access`
                      : `${REQUEST_STATUS[request.effective_status]?.label || request.effective_status}: ${request.record_name || `record #${request.record_id}`}`}
                  </strong>
                  <span className="subtle">
                    {isAdmin ? `${request.record_name || `Record #${request.record_id}`} · ` : ""}
                    {formatRelative(request.decided_at || request.created_at)}
                  </span>
                </Link>
              ))
            ) : (
              <p className="popover-item muted">{isAdmin ? "No requests are waiting for review." : "You have no access requests yet."}</p>
            )}
          </div>
          <Link className="popover-footer" to={target} onClick={() => setOpen(false)}>
            {isAdmin ? "Review all requests" : "View all requests"}
          </Link>
        </div>
      )}
    </div>
  );
}

const SECTION_TITLES = [
  ["/admin/users", "Users"],
  ["/admin/customers", "Customer assignments"],
  ["/admin/records", "Records"],
  ["/admin/requests", "Access requests"],
  ["/admin/audit", "Audit log"],
  ["/admin/security", "Security monitoring"],
  ["/admin", "Overview"],
  ["/dashboard/requests", "Access requests"],
  ["/dashboard/history", "Access history"],
  ["/dashboard", "Overview"],
  ["/records/", "Record details"],
  ["/records", "Record explorer"],
  ["/security", "Security settings"],
  ["/profile", "Profile"],
];

export default function Shell() {
  const { user } = useAuth();
  const location = useLocation();
  const isAdmin = user.role === "admin";
  const [menuOpen, setMenuOpen] = useState(false);
  const [pending, setPending] = useState(0);
  const title = SECTION_TITLES.find(([prefix]) => location.pathname.startsWith(prefix))?.[1] || "";

  // The admin pending-request count is refreshed on navigation (a cheap, capped count query).
  useEffect(() => {
    if (!isAdmin) return undefined;
    let active = true;
    accessApi
      .requests({ status: "pending", page_size: 1 })
      .then((data) => active && setPending(data.total))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAdmin, location.pathname]);

  useEffect(() => {
    document.title = title ? `${title} · BioLockDB` : "BioLockDB";
  }, [title]);

  return (
    <div className="app-shell">
      <a className="sr-only" href="#main">
        Skip to content
      </a>
      <Sidebar open={menuOpen} onNavigate={() => setMenuOpen(false)} counts={{ pending }} />
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />}
      <div className="main">
        <header className="topbar">
          <button
            className="icon-button menu-button"
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((value) => !value)}
          >
            {menuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          <div className="topbar-title">
            {isAdmin ? "Administration" : "Workspace"} / <strong>{title}</strong>
          </div>
          <div className="topbar-actions">
            <RecordSearch searchBase={isAdmin ? "/admin/records" : "/records"} />
            <ThemeToggle />
            <Notifications isAdmin={isAdmin} pendingCount={pending} />
          </div>
        </header>
        <main id="main" className="page" tabIndex={-1}>
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
