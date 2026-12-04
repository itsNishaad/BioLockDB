import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Field, PasswordField, PasswordRules } from "../Components/forms";
import { Alert } from "../Components/ui";
import { passwordIsValid } from "../lib/password";
import AuthLayout from "./AuthLayout";

const USERNAME = /^[A-Za-z0-9._-]{3,40}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ full_name: "", username: "", email: "", password: "", confirm: "" });
  const [touched, setTouched] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const errors = {
    full_name: !form.full_name.trim() ? "Enter your full name." : "",
    username: !USERNAME.test(form.username) ? "Use 3–40 letters, numbers, dots, dashes or underscores." : "",
    email: !EMAIL.test(form.email.trim()) ? "Enter a valid email address." : "",
    password: !passwordIsValid(form.password, form.username) ? "The password does not meet every requirement." : "",
    confirm: form.confirm !== form.password || !form.confirm ? "The passwords do not match." : "",
  };
  const show = (field) => (touched[field] ? errors[field] : "");
  const update = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));
  const blur = (field) => () => setTouched((current) => ({ ...current, [field]: true }));

  async function submit(event) {
    event.preventDefault();
    setTouched({ full_name: true, username: true, email: true, password: true, confirm: true });
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    setError("");
    try {
      await register({
        full_name: form.full_name.trim(),
        username: form.username.trim(),
        email: form.email.trim(),
        password: form.password,
      });
      navigate("/login", { replace: true, state: { created: true, username: form.username.trim() } });
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Create account" wide>
      <h2>Create your account</h2>
      <p className="page-subtitle">
        New accounts start with standard access. An administrator assigns which customer accounts you can view.
      </p>
      <form className="form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field
            label="Full name"
            value={form.full_name}
            onChange={update("full_name")}
            onBlur={blur("full_name")}
            error={show("full_name")}
            autoComplete="name"
            maxLength={160}
            autoFocus
          />
          <Field
            label="Username"
            value={form.username}
            onChange={update("username")}
            onBlur={blur("username")}
            error={show("username")}
            autoComplete="username"
            maxLength={40}
            hint="Letters, numbers, dots, dashes or underscores."
          />
          <Field
            className="span-2"
            label="Work email"
            type="email"
            value={form.email}
            onChange={update("email")}
            onBlur={blur("email")}
            error={show("email")}
            autoComplete="email"
            maxLength={254}
          />
          <PasswordField
            label="Password"
            value={form.password}
            onChange={update("password")}
            onBlur={blur("password")}
            error={show("password")}
            autoComplete="new-password"
            maxLength={128}
          />
          <PasswordField
            label="Confirm password"
            value={form.confirm}
            onChange={update("confirm")}
            onBlur={blur("confirm")}
            error={show("confirm")}
            autoComplete="new-password"
            maxLength={128}
          />
        </div>
        <PasswordRules password={form.password} username={form.username} />
        {error && <Alert tone="danger">{error}</Alert>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Creating account…" : "Create account"}
        </button>
      </form>
      <p className="auth-switch">
        Already registered? <Link to="/login">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
