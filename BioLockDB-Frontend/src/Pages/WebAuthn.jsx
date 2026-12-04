import { useState } from "react";
import { Cloud, KeyRound, Pencil, Plus, Smartphone, Trash2 } from "lucide-react";
import { useAsync } from "../hooks/useAsync";
import { useToast } from "../context/ToastContext";
import { webauthnApi } from "../services/api";
import { formatDateTime, formatRelative } from "../lib/format";
import { registerAuthenticator, webauthnUnavailableReason } from "../lib/webauthn";
import Modal from "../Components/Modal";
import ReauthDialog from "../Components/ReauthDialog";
import { Field } from "../Components/forms";
import { Alert, Badge, Card, EmptyState, LoadError, Loading, PageHeader } from "../Components/ui";

const TRANSPORT_LABEL = {
  internal: "Built into this device",
  hybrid: "Phone (cross-device)",
  usb: "USB",
  nfc: "NFC",
  ble: "Bluetooth",
};

function RenameDialog({ credential, onClose, onSaved }) {
  const [nickname, setNickname] = useState(credential.nickname || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    if (!nickname.trim()) return setError("Enter a name.");
    setBusy(true);
    try {
      await webauthnApi.rename(credential.id, nickname.trim());
      onSaved();
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }
  return (
    <Modal title="Rename authenticator" onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit}>
        <Field label="Name" value={nickname} maxLength={60} onChange={(event) => setNickname(event.target.value)} error={error} autoFocus />
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function WebAuthn() {
  const toast = useToast();
  const credentials = useAsync(() => webauthnApi.credentials(), []);
  const [dialog, setDialog] = useState(null);
  const [nickname, setNickname] = useState("");
  const unsupported = webauthnUnavailableReason();
  const list = credentials.data?.credentials || [];

  const close = () => setDialog(null);
  const refresh = () => credentials.reload({ quiet: true });

  return (
    <div className="stack-lg">
      <PageHeader
        title="Security settings"
        subtitle="Passkeys and security keys registered to your account. One of them is needed each time you open a protected record."
        actions={
          <button
            className="btn btn-primary"
            disabled={Boolean(unsupported)}
            onClick={() => {
              setNickname("");
              setDialog({ type: "add" });
            }}
          >
            <Plus size={16} aria-hidden="true" /> Add authenticator
          </button>
        }
      />
      {unsupported && <Alert tone="warning">{unsupported}</Alert>}

      <div className="grid grid-main-side">
        <Card title="Registered authenticators" flush>
          {credentials.loading && !credentials.data ? (
            <Loading />
          ) : credentials.error ? (
            <div className="card-body">
              <LoadError error={credentials.error} onRetry={credentials.reload} />
            </div>
          ) : !list.length ? (
            <EmptyState icon={KeyRound} title="No authenticators registered">
              Add a passkey (for example Windows Hello, Touch ID or a phone) or a hardware security key.
            </EmptyState>
          ) : (
            <ul className="list">
              {list.map((credential) => (
                <li className="list-item" key={credential.id}>
                  <span className="list-icon">
                    {credential.transports?.includes("internal") ? <Smartphone size={16} /> : <KeyRound size={16} />}
                  </span>
                  <div className="list-item-main">
                    <span className="cell-primary">{credential.nickname || "Unnamed authenticator"}</span>
                    <span className="cell-meta">
                      Added {formatDateTime(credential.created_at)} ·{" "}
                      {credential.last_used_at ? `last used ${formatRelative(credential.last_used_at)}` : "no recorded use"}
                    </span>
                    <span className="row" style={{ marginTop: 6 }}>
                      {(credential.transports || []).map((transport) => (
                        <Badge key={transport}>{TRANSPORT_LABEL[transport] || transport}</Badge>
                      ))}
                      {credential.backed_up && (
                        <Badge icon={Cloud} title="This passkey is synced by its provider (for example iCloud Keychain or Google Password Manager).">
                          Synced passkey
                        </Badge>
                      )}
                    </span>
                  </div>
                  <button
                    className="icon-button"
                    aria-label={`Rename ${credential.nickname || "authenticator"}`}
                    onClick={() => setDialog({ type: "rename", credential })}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label={`Remove ${credential.nickname || "authenticator"}`}
                    onClick={() => setDialog({ type: "remove", credential })}
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="How device verification works">
          <div className="stack text-sm muted">
            <p>
              When you open a protected record, your browser asks one of the authenticators listed here to sign a one-time challenge. You
              unlock it the way you normally do — fingerprint, face recognition or PIN.
            </p>
            <p>
              <strong>Your fingerprint or face never leaves your device.</strong> BioLockDB stores only each authenticator’s public key and
              checks the signature it returns.
            </p>
            <p>
              Only authenticators registered to <strong>your</strong> account are accepted. A phone can be used through your browser’s
              cross-device (QR code) option only if that phone holds a passkey registered here — scanning a code with any other device does
              not grant access.
            </p>
            <p>Adding or removing an authenticator requires your password, and both actions are recorded in the audit log.</p>
          </div>
        </Card>
      </div>

      {dialog?.type === "add" && (
        <ReauthDialog
          title="Add an authenticator"
          description="Confirm your password, then follow your browser’s prompt to create a passkey or use a security key."
          confirmLabel="Continue"
          onClose={close}
          onConfirm={async (password) => {
            await registerAuthenticator(password, nickname.trim() || undefined);
            toast.success("Authenticator added.");
            close();
            refresh();
          }}
        >
          <Field
            label="Name"
            optional
            placeholder="For example: Work laptop, YubiKey"
            value={nickname}
            maxLength={60}
            onChange={(event) => setNickname(event.target.value)}
          />
        </ReauthDialog>
      )}
      {dialog?.type === "remove" && (
        <ReauthDialog
          title="Remove authenticator"
          description={`“${dialog.credential.nickname || "This authenticator"}” will no longer be able to verify your identity. Any unused authorizations it created are revoked.`}
          confirmLabel="Remove"
          tone="danger"
          onClose={close}
          onConfirm={async (password) => {
            await webauthnApi.remove(dialog.credential.id, password);
            toast.success("Authenticator removed.");
            close();
            refresh();
          }}
        >
          {list.length === 1 && (
            <Alert tone="warning">This is your only authenticator. You will not be able to open protected records until you add another.</Alert>
          )}
        </ReauthDialog>
      )}
      {dialog?.type === "rename" && (
        <RenameDialog
          credential={dialog.credential}
          onClose={close}
          onSaved={() => {
            toast.success("Authenticator renamed.");
            close();
            refresh();
          }}
        />
      )}
    </div>
  );
}
