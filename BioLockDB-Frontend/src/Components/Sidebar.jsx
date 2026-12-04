import {
  Activity,
  ContactRound,
  Database,
  FileClock,
  KeyRound,
  LayoutDashboard,
  LogOut,
  ScrollText,
  ShieldAlert,
  UserRound,
  Users,
} from "lucide-react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ROLE_LABEL } from "../lib/labels";
import { initials } from "../lib/format";
import Brand from "./Brand";

const USER_NAV = [
  {
    label: "Workspace",
    links: [
      { to: "/dashboard", label: "Overview", icon: LayoutDashboard, end: true },
      { to: "/records", label: "Record explorer", icon: Database },
      { to: "/dashboard/requests", label: "Access requests", icon: FileClock },
      { to: "/dashboard/history", label: "Access history", icon: Activity },
    ],
  },
  {
    label: "Account",
    links: [
      { to: "/security", label: "Security settings", icon: KeyRound },
      { to: "/profile", label: "Profile", icon: UserRound },
    ],
  },
];

const ADMIN_NAV = [
  {
    label: "Administration",
    links: [
      { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
      { to: "/admin/users", label: "Users", icon: Users },
      { to: "/admin/customers", label: "Customer assignments", icon: ContactRound },
      { to: "/admin/records", label: "Records", icon: Database },
      { to: "/admin/requests", label: "Access requests", icon: FileClock, countKey: "pending" },
    ],
  },
  {
    label: "Oversight",
    links: [
      { to: "/admin/audit", label: "Audit log", icon: ScrollText },
      { to: "/admin/security", label: "Security monitoring", icon: ShieldAlert },
    ],
  },
  {
    label: "Account",
    links: [
      { to: "/security", label: "Security settings", icon: KeyRound },
      { to: "/profile", label: "Profile", icon: UserRound },
    ],
  },
];

export default function Sidebar({ open, onNavigate, counts = {} }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const sections = user?.role === "admin" ? ADMIN_NAV : USER_NAV;

  return (
    <aside className={`sidebar${open ? " open" : ""}`} aria-label="Main navigation">
      <div className="sidebar-brand">
        <Brand size="sm" />
      </div>
      <nav>
        {sections.map((section) => (
          <div key={section.label}>
            <div className="nav-label">{section.label}</div>
            {section.links.map(({ to, label, icon: Icon, end, countKey }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                onClick={onNavigate}
                className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
              >
                <Icon size={17} aria-hidden="true" />
                {label}
                {countKey && counts[countKey] > 0 && (
                  <span className="nav-count" aria-label={`${counts[countKey]} pending`}>
                    {counts[countKey]}
                  </span>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="identity">
          <span className="avatar" aria-hidden="true">
            {initials(user?.full_name)}
          </span>
          <div style={{ minWidth: 0 }}>
            <span className="identity-name">{user?.full_name}</span>
            <span className="identity-role">
              {ROLE_LABEL[user?.role] || "User"} · @{user?.username}
            </span>
          </div>
        </div>
        <button
          className="nav-link"
          style={{ width: "100%", border: 0, background: "none" }}
          onClick={async () => {
            await logout();
            navigate("/login", { replace: true });
          }}
        >
          <LogOut size={17} aria-hidden="true" />
          Sign out
        </button>
      </div>
    </aside>
  );
}

