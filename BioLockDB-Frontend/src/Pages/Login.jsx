import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Fingerprint, Eye, EyeOff, LockKeyhole, Shield } from "lucide-react";
import Brand from "../components/Brand";
import Field from "../components/Field";
import { useAuth } from "../context/AuthContext";
export default function Login() {
  const [identity, setIdentity] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  async function submit(e) {
    e.preventDefault();
    setError("");
    if (!identity.trim() || !password) {
      setError("Enter your username or email and password.");
      return;
    }
    setBusy(true);
    try {
      const user = await login(identity, password);
      navigate(user.role === "admin" ? "/admin" : "/dashboard");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <div className="auth-visual">
        <Brand />
        <div className="visual-content">
          <div className="visual-orb">
            <Fingerprint size={62} />
          </div>
          <p className="eyebrow">IDENTITY-BOUND DATA SECURITY</p>
          <h1>
            Your data.
            <br />
            Under your control.
          </h1>
          <p>
            Protect sensitive transactions with database-enforced access and fresh
            device verification.
          </p>
          <div className="visual-foot">
            <span className="live-dot" /> All systems operational <span>•</span>{" "}
            WebAuthn ready
          </div>
        </div>
      </div>
      <main className="auth-panel">
        <div className="auth-box">
          <div className="mobile-brand">
            <Brand />
          </div>
          <div className="auth-kicker">
            <LockKeyhole size={16} /> SECURE SIGN IN
          </div>
          <h2>Welcome back</h2>
          <p className="muted">Sign in to your BioLockDB workspace.</p>
          <form onSubmit={submit} className="auth-form">
            <Field
              label="Username or email"
              value={identity}
              onChange={(e) => setIdentity(e.target.value)}
              autoComplete="username"
              placeholder="you@organization.com"
            />
            <label className="field">
              <span>Password</span>
              <div className="password-wrap">
                <input
                  type={show ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  aria-label={show ? "Hide password" : "Show password"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>
            {error && <div className="form-error">{error}</div>}
            <button className="primary-btn wide" disabled={busy}>
              {busy ? "Signing in…" : "Sign in securely"}
            </button>
          </form>
          <p className="auth-switch">
            New to BioLockDB? <Link to="/register">Create an account</Link>
          </p>
          <div className="auth-note">
            <Shield size={15} /> Protected by database-level access controls
          </div>
        </div>
        <footer className="auth-footer">
          © 2026 BioLockDB <span>•</span> Privacy-first by design
        </footer>
      </main>
    </div>
  );
}
