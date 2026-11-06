import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Brand from "../components/Brand";
import Field from "../components/Field";
import { useAuth } from "../context/AuthContext";
export default function Register() {
  const [form, setForm] = useState({
    full_name: "",
    username: "",
    email: "",
    password: "",
    confirm: "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { register } = useAuth();
  const nav = useNavigate();
  const change = (e) => setForm({ ...form, [e.target.name]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    setError("");
    if (Object.values(form).some((v) => !v.trim()))
      return setError("Complete every field.");
    if (form.password.length < 10)
      return setError("Use a password with at least 10 characters.");
    if (form.password !== form.confirm)
      return setError("Passwords do not match.");
    setBusy(true);
    try {
      await register({
        full_name: form.full_name,
        username: form.username,
        email: form.email,
        password: form.password,
      });
      nav("/login", {
        state: { message: "Account created. Sign in to continue." },
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="register-page">
      <header className="register-header">
        <Brand />
        <Link to="/login" className="text-link">
          <ArrowLeft size={16} /> Back to sign in
        </Link>
      </header>
      <main className="register-card">
        <span className="eyebrow">CREATE YOUR ACCOUNT</span>
        <h1>Join BioLockDB</h1>
        <p className="muted">
          Your account starts with standard user access. Administrators are
          provisioned separately.
        </p>
        <form onSubmit={submit} className="register-grid">
          <Field
            label="Full name"
            name="full_name"
            value={form.full_name}
            onChange={change}
            autoComplete="name"
          />
          <Field
            label="Username"
            name="username"
            value={form.username}
            onChange={change}
            autoComplete="username"
          />
          <Field
            label="Email address"
            name="email"
            type="email"
            value={form.email}
            onChange={change}
            autoComplete="email"
          />
          <div />
          <Field
            label="Password"
            name="password"
            type="password"
            value={form.password}
            onChange={change}
            autoComplete="new-password"
          />
          <Field
            label="Confirm password"
            name="confirm"
            type="password"
            value={form.confirm}
            onChange={change}
            autoComplete="new-password"
          />
          {error && <div className="form-error span-two">{error}</div>}
          <button className="primary-btn span-two" disabled={busy}>
            {busy ? "Creating account…" : "Create account"}
          </button>
        </form>
        <p className="auth-switch">
          Already registered? <Link to="/login">Sign in</Link>
        </p>
      </main>
    </div>
  );
}
