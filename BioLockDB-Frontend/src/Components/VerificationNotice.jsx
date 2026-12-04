import { Link } from "react-router-dom";
import { Fingerprint, Loader2 } from "lucide-react";
import { STAGE_LABEL } from "../hooks/useDeviceVerification";
import { Alert } from "./ui";

/** Progress and error messages for a running step-up verification. */
export default function VerificationNotice({ stage, error, onRetry }) {
  if (STAGE_LABEL[stage])
    return (
      <div className="row text-sm muted" role="status" aria-live="polite">
        {stage === "device" ? <Fingerprint size={16} /> : <Loader2 size={16} className="spin" />}
        {STAGE_LABEL[stage]}
      </div>
    );
  if (stage !== "error" || !error) return null;
  const code = error.code || "";
  if (code === "NO_AUTHENTICATOR")
    return (
      <Alert tone="warning" title="No authenticator registered">
        Register a passkey or security key in <Link to="/security">Security settings</Link>, then try again.
      </Alert>
    );
  if (code === "APPROVAL_REQUIRED")
    return (
      <Alert tone="warning" title="Approval no longer valid">
        {error.message} Your approval may have expired, been used or been revoked.
      </Alert>
    );
  return (
    <Alert
      tone="danger"
      title={code.startsWith("DEVICE_") || code === "UNSUPPORTED" ? "Device verification did not complete" : "Verification failed"}
      action={
        onRetry && (
          <button className="btn btn-secondary btn-sm" onClick={onRetry}>
            Try again
          </button>
        )
      }
    >
      {error.message}
    </Alert>
  );
}
