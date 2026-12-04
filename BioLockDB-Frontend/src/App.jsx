import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import ErrorBoundary from "./Components/ErrorBoundary";
import Shell from "./Components/Shell";
import { Loading } from "./Components/ui";
import Login from "./Pages/Login";
import Register from "./Pages/Register";
import Dashboard from "./Pages/Dashboard";
import Requests from "./Pages/Requests";
import History from "./Pages/History";
import Profile from "./Pages/Profile";
import Records from "./Pages/Records";
import RecordDetail from "./Pages/RecordDetail";
import WebAuthn from "./Pages/WebAuthn";
import Admin from "./Pages/Admin";
import AdminUsers from "./Pages/AdminUsers";
import AdminCustomers from "./Pages/AdminCustomers";
import AdminRecords from "./Pages/AdminRecords";
import AdminRequests from "./Pages/AdminRequests";
import AdminAudit from "./Pages/AdminAudit";
import AdminSecurity from "./Pages/AdminSecurity";
import NotFound from "./Pages/NotFound";

const home = (user) => (user?.role === "admin" ? "/admin" : "/dashboard");

/** Client-side routing guard for navigation only; every API call is authorized by the server. */
function RequireAuth({ admin = false, standard = false, children }) {
  const { user, status } = useAuth();
  const location = useLocation();
  if (status === "checking") return <Loading label="Restoring your session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (admin && user.role !== "admin") return <Navigate to="/dashboard" replace />;
  if (standard && user.role === "admin") return <Navigate to="/admin" replace />;
  return children;
}

function PublicOnly({ children }) {
  const { user, status } = useAuth();
  if (status === "checking") return <Loading label="Restoring your session…" />;
  return user ? <Navigate to={home(user)} replace /> : children;
}

function Home() {
  const { user, status } = useAuth();
  if (status === "checking") return <Loading label="Restoring your session…" />;
  return <Navigate to={user ? home(user) : "/login"} replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
              <Route path="/register" element={<PublicOnly><Register /></PublicOnly>} />
              <Route element={<RequireAuth><Shell /></RequireAuth>}>
                <Route path="/dashboard" element={<RequireAuth standard><Dashboard /></RequireAuth>} />
                <Route path="/dashboard/requests" element={<RequireAuth standard><Requests /></RequireAuth>} />
                <Route path="/dashboard/history" element={<RequireAuth standard><History /></RequireAuth>} />
                <Route path="/dashboard/profile" element={<Navigate to="/profile" replace />} />
                <Route path="/records" element={<RequireAuth standard><Records /></RequireAuth>} />
                <Route path="/records/:id" element={<RecordDetail />} />
                <Route path="/security" element={<WebAuthn />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/admin" element={<RequireAuth admin><Admin /></RequireAuth>} />
                <Route path="/admin/users" element={<RequireAuth admin><AdminUsers /></RequireAuth>} />
                <Route path="/admin/customers" element={<RequireAuth admin><AdminCustomers /></RequireAuth>} />
                <Route path="/admin/records" element={<RequireAuth admin><AdminRecords /></RequireAuth>} />
                <Route path="/admin/requests" element={<RequireAuth admin><AdminRequests /></RequireAuth>} />
                <Route path="/admin/audit" element={<RequireAuth admin><AdminAudit /></RequireAuth>} />
                <Route path="/admin/security" element={<RequireAuth admin><AdminSecurity /></RequireAuth>} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
