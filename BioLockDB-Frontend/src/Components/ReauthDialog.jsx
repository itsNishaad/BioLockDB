import { useState } from "react";
import Modal from "./Modal";
import { PasswordField } from "./forms";

/**
 * Asks for the current password before a security-sensitive change (adding or removing an
 * authenticator). The password is sent once with the action and never stored.
 */
export default function ReauthDialog({ title, description, confirmLabel, tone = "primary", onConfirm, onClose, children }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    if (!password) return setError("Enter your current password.");
    setBusy(true);
    setError("");
    try {
      await onConfirm(password);
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={title} description={description} onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit}>
        {children}
        <PasswordField
          label="Current password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          error={error}
          autoFocus
        />
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={`btn ${tone === "danger" ? "btn-danger-solid" : "btn-primary"}`} disabled={busy}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
