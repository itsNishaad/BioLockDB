import { useEffect, useState } from "react";
import { Fingerprint, ShieldCheck } from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import Shell from "../components/Shell";
import { api } from "../services/api";

export default function WebAuthn() {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [credentials, setCredentials] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function loadCredentials() {
    try {
      const { data } = await api.get("/webauthn/credentials");
      setCredentials(data.credentials || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // The loader updates state only after its asynchronous API response.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadCredentials();
  }, []);

  async function enroll() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      if (!window.isSecureContext || !window.PublicKeyCredential) {
        throw new Error(
          "Passkeys are unavailable in this browser context. Open BioLockDB on localhost or use a supported secure browser.",
        );
      }
      const { data: options } = await api.post(
        "/webauthn/register/options",
        {},
      );
      const response = await startRegistration({ optionsJSON: options });
      await api.post("/webauthn/register/verify", response);
      setMessage("Authenticator registered and ready for verification.");
      await loadCredentials();
    } catch (e) {
      setError(
        e.name === "NotAllowedError"
          ? "Setup was canceled or timed out. Try again and complete the prompt on your device."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeCredential(id) {
    if (
      !window.confirm(
        "Remove this authenticator? It can no longer approve sensitive access.",
      )
    )
      return;
    setError("");
    setMessage("");
    setRemoving(id);
    try {
      await api.delete(`/webauthn/credentials/${id}`);
      setMessage("Authenticator removed.");
      await loadCredentials();
    } catch (e) {
      setError(e.message);
    } finally {
      setRemoving(null);
    }
  }

  return (
    <Shell title="Security settings">
      <section className="panel security-settings">
        <div className="security-symbol large">
          <Fingerprint size={34} />
        </div>
        <span className="eyebrow">DEVICE AUTHENTICATION</span>
        <h2>Protect sensitive transactions</h2>
        <p className="muted">
          Register a passkey or platform authenticator. Your device may verify
          you with a fingerprint, face recognition, PIN, or another supported
          local method. BioLockDB never receives biometric images.
        </p>
        <button className="primary-btn" onClick={enroll} disabled={busy}>
          {busy
            ? "Complete setup on your device…"
            : "Register an authenticator"}
        </button>
        {message && <div className="success-note">{message}</div>}
        {error && <div className="form-error">{error}</div>}
        <div className="authenticator-list">
          <h3>Registered authenticators</h3>
          {loading && <p className="muted">Loading authenticators…</p>}
          {credentials.map((credential, index) => (
            <div className="activity-row" key={credential.id}>
              <Fingerprint size={17} />
              <div>
                <strong>Authenticator {credentials.length - index}</strong>
                <small>
                  Added {new Date(credential.created_at).toLocaleString()} ·{" "}
                  {credential.transports?.join(", ") || "Device authenticator"}
                </small>
              </div>
              <button
                className="row-action danger-link"
                disabled={busy || removing !== null}
                onClick={() => removeCredential(credential.id)}
              >
                {removing === credential.id ? "Removing…" : "Remove"}
              </button>
            </div>
          ))}
          {!loading && !credentials.length && (
            <p className="muted">No authenticators registered.</p>
          )}
        </div>
        <div className="security-foot">
          <ShieldCheck size={15} /> Fresh verification is required for sensitive
          transactions
        </div>
      </section>
    </Shell>
  );
}
