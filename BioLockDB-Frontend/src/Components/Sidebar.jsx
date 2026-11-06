import {
  Activity,
  ContactRound,
  Database,
  FileClock,
  LayoutDashboard,
  LogOut,
  Settings,
  Shield,
  Users,
  UserRound,
} from "lucide-react";
import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import Brand from "./Brand";

const userLinks = [
  ["/dashboard", "Overview", LayoutDashboard],
  ["/records", "Transaction explorer", Database],
  ["/dashboard/requests", "Access requests", FileClock],
  ["/dashboard/history", "Access history", Activity],
  ["/security", "Security settings", Settings],
  ["/dashboard/profile", "My profile", UserRound],
];
const adminLinks = [
  ["/admin", "Overview", LayoutDashboard],
  ["/admin/users", "User management", Users],
  ["/admin/customers", "Customer access", ContactRound],
  ["/admin/records", "Transaction management", Database],
  ["/admin/requests", "Access requests", FileClock],
  ["/admin/audit", "Audit logs", FileClock],
  ["/admin/security", "Security monitoring", Shield],
];
export default function Sidebar({ admin = false }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <aside className="sidebar">
      <Brand />
      <div className="side-label">WORKSPACE</div>
      <nav>
        {(admin ? adminLinks : userLinks).map(([to, label, Icon]) => (
          <NavLink
            key={to}
            end={to === "/dashboard" || to === "/admin"}
            to={to}
            className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
          >
            <Icon size={17} />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="side-bottom">
        <div className="identity">
          <div className="avatar">{user?.full_name?.[0] || "U"}</div>
          <div>
            <strong>{user?.full_name || "User"}</strong>
            <small>{admin ? "Administrator" : "Standard access"}</small>
          </div>
        </div>
        <button
          className="nav-link logout"
          onClick={() => {
            logout();
            navigate("/login");
          }}
        >
          <LogOut size={17} />
          Sign out
        </button>
      </div>
    </aside>
  );
}
