import { Bell, Search } from "lucide-react";
import Sidebar from "./Sidebar";
export default function Shell({ children, admin = false, title = "Overview" }) {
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
            <div className="search-box">
              <Search size={16} />
              <input aria-label="Search" placeholder="Search workspace" />
            </div>
            <button className="icon-btn" aria-label="Notifications">
              <Bell size={17} />
            </button>
          </div>
        </header>
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}
