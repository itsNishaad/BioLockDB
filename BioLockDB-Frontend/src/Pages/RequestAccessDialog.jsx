import { useState } from "react";
import { accessApi } from "../services/api";
import { SENSITIVITY } from "../lib/labels";
import { useToast } from "../context/ToastContext";
import Modal from "../Components/Modal";
import { Field } from "../Components/forms";
import { Alert, SensitivityBadge } from "../Components/ui";

const MIN_REASON = 10;

/** Submits an access request for a protected record. The server re-checks scope and state. */
export default function RequestAccessDialog({ record, onClose, onSubmitted }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const tooShort = reason.trim().length < MIN_REASON;

  async function submit(event) {
    event.preventDefault();
    if (tooShort) return setError(`Describe why you need access (at least ${MIN_REASON} characters).`);
    setBusy(true);
    setError("");
    try {
      await accessApi.request(record.id, reason.trim());
      toast.success("Access request submitted for review.");
      onSubmitted();
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Request access"
      description="An administrator reviews each request. Approved access still requires device verification each time you open the record."
      onClose={onClose}
      busy={busy}
    >
      <form className="form" onSubmit={submit}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="mono cell-primary">{record.record_name}</span>
          <SensitivityBadge level={record.sensitivity_level} />
        </div>
        {record.sensitivity_level === "highly_sensitive" && (
          <Alert tone="warning">{SENSITIVITY.highly_sensitive.description}</Alert>
        )}
        <Field
          as="textarea"
          label="Reason for access"
          rows={4}
          maxLength={2000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          hint={`${reason.trim().length} / 2000 characters · at least ${MIN_REASON}`}
          error={error}
          placeholder="For example: verifying a disputed transaction raised by the customer on 2 December."
          autoFocus
        />
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || tooShort}>
            {busy ? "Submitting…" : "Submit request"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
