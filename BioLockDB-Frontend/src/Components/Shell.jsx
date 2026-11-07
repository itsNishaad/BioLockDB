import { useState } from "react";
import { ArrowUpRight, Bell, Search, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api } from "../services/api";
import Sidebar from "./Sidebar";

export default function Shell({ children, admin = false, title = "Overview" }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [results, setResults] = useState(null);
  const [searchError, setSearchError] = useState("");
  const [searching, setSearching] = useState(false);
  const [notifications, setNotifications] = useState(null);
  const [notificationError, setNotificationError] = useState("");
  const [loadingNotifications, setLoadingNotifications] = useState(false);

  async function searchWorkspace(event) {
    event.preventDefault();
    const query = search.trim();
    if (query.length < 2) {
      setSearchError("Enter at least 2 characters to search transactions.");
      setResults([]);
      return;
    }
    setSearching(true);
    setSearchError("");
    try {
      const { data } = await api.get("/records", {
        params: { q: query, limit: 8, domain: "banking" },
      });
      setResults(data.records || []);
    } catch (error) {
      setResults([]);
      setSearchError(error.message || "Search could not be completed.");
    } finally {
      setSearching(false);
    }
  }

  function openRecord(id) {
    setResults(null);
    setSearch("");
    navigate(`/records/${id}`);
  }

  async function toggleNotifications() {
    if (notifications) {
      setNotifications(null);
      setNotificationError("");
      return;
    }
    setNotifications([]);
    setLoadingNotifications(true);
    setNotificationError("");
    try {
      const { data } = await api.get("/access/requests");
      const requests = data.requests || [];
      setNotifications(
        admin
          ? requests.filter((request) => request.request_status === "pending")
          : requests.slice(0, 8),
      );
    } catch (error) {
      setNotificationError(error.message || "Notifications could not be loaded.");
      setNotifications([]);
    } finally {
      setLoadingNotifications(false);
    }
  }

  function openNotifications() {
    setNotifications(null);
    navigate(admin ? "/admin/requests" : "/dashboard/requests");
  }

  return (
    <div className="app-shell">
      <Sidebar admin={admin} />
      <main className="main-area">
        <header className="topbar">
          <div>
            <span className="eyebrow">
              {admin ? "ADMINISTRATION" : "SECURE WORKSPACE"}
            </span>
            <h1>{title}</h1>
          </div>
          <div className="top-actions">
            <div className="workspace-search">
              <form className="search-box" role="search" onSubmit={searchWorkspace}>
                <Search size={16} aria-hidden="true" />
                <input
                  aria-label="Search transactions by ID, category, or customer ID"
                  placeholder="Search transactions or customers"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    if (!event.target.value.trim()) {
                      setResults(null);
                      setSearchError("");
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setResults(null);
                      setSearchError("");
                    }
                  }}
                />
                {search && (
                  <button
                    className="search-clear"
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearch("");
                      setResults(null);
                      setSearchError("");
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
              </form>
              {(results || searchError) && (
                <div className="search-results" role="region" aria-live="polite">
                  {searching ? (
                    <p className="search-hint">Searching transactions…</p>
                  ) : searchError ? (
                    <p className="search-hint">{searchError}</p>
                  ) : results.length ? (
                    <>
                      <div className="search-results-heading">
                        <span>TRANSACTIONS</span>
                        <span>{results.length} shown</span>
                      </div>
                      {results.map((record) => (
                        <button
                          className="search-result"
                          key={record.id}
                          type="button"
                          onClick={() => openRecord(record.id)}
                        >
                          <span>
                            <strong>{record.record_name}</strong>
                            <small>{record.category} · Row #{record.id}</small>
                          </span>
                          <ArrowUpRight size={15} />
                        </button>
                      ))}
                    </>
                  ) : (
                    <p className="search-hint">No matching transactions found.</p>
                  )}
                </div>
              )}
            </div>
            <div className="notification-menu">
              <button
                className="icon-btn"
                aria-label="Notifications"
                aria-expanded={notifications !== null}
                onClick={toggleNotifications}
              >
                <Bell size={17} />
              </button>
              {notifications !== null && (
                <section className="notification-popover" aria-label="Notifications">
                  <div className="notification-heading">
                    <div>
                      <strong>{admin ? "Pending access requests" : "Request updates"}</strong>
                      <small>{admin ? "Needs your review" : "Your recent activity"}</small>
                    </div>
                    <button
                      className="search-clear"
                      aria-label="Close notifications"
                      onClick={() => setNotifications(null)}
                    >
                      <X size={15} />
                    </button>
                  </div>
                  {loadingNotifications ? (
                    <p className="search-hint">Loading notifications…</p>
                  ) : notificationError ? (
                    <p className="search-hint">{notificationError}</p>
                  ) : notifications.length ? (
                    <div className="notification-list">
                      {notifications.slice(0, 8).map((request) => (
                        <button
                          className="notification-item"
                          key={request.id}
                          onClick={openNotifications}
                        >
                          <span className={`notification-dot status-${request.request_status}`} />
                          <span className="notification-copy">
                            <strong>
                              {admin
                                ? `${request.username} requested access`
                                : `Request ${request.request_status}`}
                            </strong>
                            <small>{request.record_name} · {new Date(request.created_at).toLocaleDateString()}</small>
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="search-hint">
                      {admin ? "No access requests need review." : "No access request updates yet."}
                    </p>
                  )}
                  <button className="notification-footer" onClick={openNotifications}>
                    {admin ? "Review access requests" : "View my requests"}
                  </button>
                </section>
              )}
            </div>
          </div>
        </header>
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}
