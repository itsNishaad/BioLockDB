import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { LogIn } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { Field, PasswordField } from "../Components/forms";
import { Alert } from "../Components/ui";
import AuthLayout from "./AuthLayout";

export default function Login() {
  const { login, notice, clearNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const created = location.state?.created;
  const [identity, setIdentity] = useState(location.state?.username || "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (!identity.trim() || !password) return setError("Enter your username or email and your password.");
    setBusy(true);
    setError("");
    try {
      const user = await login(identity.trim(), password);
      clearNotice();
      const from = location.state?.from;
      const allowed = from && (user.role === "admin" ? !from.startsWith("/dashboard") : !from.startsWith("/admin"));
      navigate(allowed ? from : user.role === "admin" ? "/admin" : "/dashboard", { replace: true });
    } catch (caught) {
      setError(caught.message);
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Sign in">
      <h2>Sign in</h2>
      <p className="page-subtitle">Use your BioLockDB username or email address.</p>
      <div className="stack">
        {created && (
          <Alert tone="success" title="Account created">
            Sign in to continue. An administrator assigns the customer accounts you can access.
          </Alert>
        )}
        {notice && !created && <Alert tone="warning">{notice}</Alert>}
        <form className="form" onSubmit={submit} noValidate>
          <Field
            label="Username or email"
            value={identity}
            onChange={(event) => setIdentity(event.target.value)}
            autoComplete="username"
            autoFocus={!identity}
            maxLength={254}
          />
          <PasswordField
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            autoFocus={Boolean(identity)}
            maxLength={128}
          />
          {error && <Alert tone="danger">{error}</Alert>}
          <button className="btn btn-primary btn-block" disabled={busy}>
            <LogIn size={16} aria-hidden="true" />
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
      <p className="auth-switch">
        New to BioLockDB? <Link to="/register">Create an account</Link>
      </p>
    </AuthLayout>
  );
}
