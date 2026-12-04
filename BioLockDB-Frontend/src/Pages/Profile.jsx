import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { formatDateTime } from "../lib/format";
import { ROLE_LABEL } from "../lib/labels";
import { Field } from "../Components/forms";
import { Card, KeyValue, PageHeader, Segmented } from "../Components/ui";
import { useTheme } from "../hooks/useTheme";

const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Profile() {
  const { user, updateProfile } = useAuth();
  const toast = useToast();
  const { preference, theme, setPreference } = useTheme();
  const [form, setForm] = useState({ full_name: user.full_name, email: user.email });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const changed = form.full_name.trim() !== user.full_name || form.email.trim() !== user.email;

  async function submit(event) {
    event.preventDefault();
    if (!form.full_name.trim()) return setError("Enter your full name.");
    if (!EMAIL.test(form.email.trim())) return setError("Enter a valid email address.");
    setBusy(true);
    setError("");
    try {
      await updateProfile({ full_name: form.full_name.trim(), email: form.email.trim() });
      toast.success("Profile updated.");
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Profile" subtitle="Your account details. Your username and role can only be changed by an administrator." />
      <div className="grid grid-main-side">
        <Card title="Personal details">
          <form className="form" onSubmit={submit}>
            <div className="form-grid">
              <Field
                label="Full name"
                value={form.full_name}
                maxLength={160}
                autoComplete="name"
                onChange={(event) => setForm({ ...form, full_name: event.target.value })}
              />
              <Field
                label="Email"
                type="email"
                value={form.email}
                maxLength={254}
                autoComplete="email"
                onChange={(event) => setForm({ ...form, email: event.target.value })}
              />
            </div>
            {error && <p className="field-error" role="alert">{error}</p>}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!changed || busy}
                onClick={() => setForm({ full_name: user.full_name, email: user.email })}
              >
                Reset
              </button>
              <button className="btn btn-primary" disabled={!changed || busy}>
                {busy ? "Saving…" : "Save changes"}
              </button>
            </div>
          </form>
        </Card>
        <div className="stack-lg">
          <Card title="Account">
            <KeyValue
              items={[
                ["Username", <span className="mono">@{user.username}</span>],
                ["Role", ROLE_LABEL[user.role]],
                ["Status", user.account_status === "active" ? "Active" : "Disabled"],
                ["Member since", formatDateTime(user.created_at)],
                ["Last sign-in", formatDateTime(user.last_login_at)],
              ]}
            />
          </Card>
          <Card title="Appearance" subtitle="Saved in this browser.">
            <div className="stack">
              <Segmented label="Colour theme" options={THEME_OPTIONS} value={preference} onChange={setPreference} />
              <p className="muted">
                {preference === "system"
                  ? `Following your device setting (currently ${theme}).`
                  : `Always ${theme}, whatever your device setting.`}
              </p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
