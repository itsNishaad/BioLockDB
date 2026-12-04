import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  CircleSlash,
  Clock,
  EyeOff,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  LockKeyholeOpen,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useAsync } from "../hooks/useAsync";
import { useDeviceVerification } from "../hooks/useDeviceVerification";
import { accessApi, recordsApi } from "../services/api";
import { formatDateTime, formatRelative } from "../lib/format";
import { SENSITIVITY } from "../lib/labels";
import { webauthnUnavailableReason } from "../lib/webauthn";
import VerificationNotice from "../Components/VerificationNotice";
import { ConfirmDialog } from "../Components/Modal";
import {
  AccessStateBadge,
  Alert,
  Card,
  EmptyState,
  KeyValue,
  LoadError,
  Loading,
  PageHeader,
  RequestStatusBadge,
  SensitivityBadge,
} from "../Components/ui";
import RecordContent from "./RecordContent";
import RequestAccessDialog from "./RequestAccessDialog";

function Requirement({ status, icon, title, children }) {
  const icons = { met: CheckCircle2, waiting: Clock, blocked: CircleSlash, todo: Circle };
  const Icon = icon || icons[status];
  const spoken = { met: "Complete", waiting: "Waiting", blocked: "Blocked", todo: "To do" }[status];
  return (
    <li className={`requirement requirement--${status}`}>
      <Icon size={18} aria-hidden="true" />
      <div>
        <strong>
          {title}
          <span className="sr-only"> — {spoken}</span>
        </strong>
        <span>{children}</span>
      </div>
    </li>
  );
}

function Requirements({ status, isAdmin }) {
  const { record, access } = status;
  const request = access.request;
  const approvalStatus = { verification_required: "met", pending: "waiting" }[access.state] || "todo";
  const level = record.sensitivity_level;
  return (
    <ul className="requirements" aria-label="Access requirements">
      {!isAdmin && (
        <Requirement status="met" icon={UserCheck} title="Assigned to your account">
          Customer {record.customer_id} is linked to your user.
        </Requirement>
      )}
      {isAdmin ? (
        <Requirement status="met" title="Administrator access">
          No request is needed, but every read is verified on your device and recorded in the audit log.
        </Requirement>
      ) : (
        <Requirement status={approvalStatus} title="Approved access request">
          {access.state === "verification_required"
            ? request?.expires_at
              ? `Approved — valid until ${formatDateTime(request.expires_at)}${level === "highly_sensitive" ? " for a single read" : ""}.`
              : "Approved."
            : access.state === "pending"
              ? `Submitted ${formatRelative(request?.created_at)} and waiting for an administrator.`
              : request && ["rejected", "revoked", "expired", "used", "cancelled"].includes(request.status)
                ? `Your last request was ${request.status}. Submit a new request to continue.`
                : "Submit a request explaining why you need this record."}
        </Requirement>
      )}
      <Requirement
        status={access.authenticator_count > 0 ? "met" : "blocked"}
        icon={KeyRound}
        title="Registered authenticator"
      >
        {access.authenticator_count > 0 ? (
          `${access.authenticator_count} passkey or security key registered to your account.`
        ) : (
          <>
            None registered. <Link to="/security">Add one in Security settings</Link>.
          </>
        )}
      </Requirement>
      <Requirement status="todo" icon={Fingerprint} title="Fresh device verification">
        Required for every read. The authorization it creates works once, for this record only, and expires within a minute.
      </Requirement>
    </ul>
  );
}

function RecordDetail({ id }) {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user.role === "admin";
  const status = useAsync(() => recordsApi.status(id), [id]);
  const verification = useDeviceVerification(id);
  const [opened, setOpened] = useState(null);
  const [openError, setOpenError] = useState(null);
  const [requesting, setRequesting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);

  const record = status.data?.record;
  const access = status.data?.access;
  const isProtected = record && ["sensitive", "highly_sensitive"].includes(record.sensitivity_level);

  // Open-tier records are read directly (the read is audited); protected ones wait for
  // verification. The ref keeps React StrictMode's double effect run from reading twice.
  const recordId = record?.id;
  const openTier = Boolean(record) && !isProtected && access?.state === "open";
  const readStarted = useRef(null);
  useEffect(() => {
    if (!openTier || readStarted.current === recordId) return;
    readStarted.current = recordId;
    recordsApi.read(recordId).then(setOpened).catch(setOpenError);
  }, [openTier, recordId]);

  async function verifyAndOpen() {
    const result = await verification.run((authorization) => recordsApi.readProtected(id, authorization));
    if (result) {
      setOpened(result);
      // Single-use approvals are consumed by this read; refresh the requirement state.
      if (!isAdmin && record.sensitivity_level === "highly_sensitive") status.reload({ quiet: true });
    }
  }

  async function cancelRequest() {
    setCancelBusy(true);
    try {
      await accessApi.cancel(access.request.id);
      toast.success("Request cancelled.");
      setCancelling(false);
      status.reload({ quiet: true });
    } catch (error) {
      toast.error(error.message);
    } finally {
      setCancelBusy(false);
    }
  }

  const back = (
    <Link className="back-link" to={isAdmin ? "/admin/records" : "/records"}>
      <ArrowLeft size={15} aria-hidden="true" /> {isAdmin ? "Records" : "Record explorer"}
    </Link>
  );

  if (status.loading && !status.data) return <Loading />;
  if (status.error)
    return (
      <div className="stack-lg">
        <PageHeader title="Record" back={back} />
        {status.error.response?.status === 404 ? (
          <Card>
            <EmptyState icon={EyeOff} title="Record not available">
              It does not exist, or it is not assigned to your account.
            </EmptyState>
          </Card>
        ) : (
          <LoadError error={status.error} onRetry={status.reload} />
        )}
      </div>
    );

  const unsupported = webauthnUnavailableReason();
  const level = SENSITIVITY[record.sensitivity_level];

  return (
    <div className="stack-lg">
      <PageHeader
        back={back}
        title={<span className="mono">{record.record_name}</span>}
        subtitle={`${record.category}${record.customer_id ? ` · Customer ${record.customer_id}` : " · No customer assigned"}`}
        actions={
          <div className="row">
            <SensitivityBadge level={record.sensitivity_level} />
            {!isAdmin && <AccessStateBadge state={access.state} />}
          </div>
        }
      />

      <div className="grid grid-main-side">
        <Card flush title={opened ? "Record contents" : "Protected contents"}>
          {opened ? (
            <>
              <div className="security-banner" role="status">
                <ShieldCheck size={16} aria-hidden="true" />
                {opened.verified
                  ? `Opened after device verification at ${formatDateTime(opened.accessed_at)}. The authorization has been used and cannot be reused.`
                  : `Opened at ${formatDateTime(opened.accessed_at)}. This read was recorded in the audit log.`}
                <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => { setOpened(null); verification.reset(); }}>
                  <EyeOff size={14} aria-hidden="true" /> Hide
                </button>
              </div>
              <div className="card-body">
                <RecordContent data={opened.record.record_data} />
              </div>
            </>
          ) : !isProtected ? (
            <div className="card-body">
              {openError ? <LoadError error={openError} /> : <Loading label="Opening record…" />}
            </div>
          ) : (
            <div className="lock-panel">
              {access.state === "verification_required" ? (
                <>
                  <span className={`lock-icon${verification.busy ? " lock-icon--active" : ""}`}>
                    {verification.busy ? <Fingerprint size={26} /> : <LockKeyhole size={26} />}
                  </span>
                  <h2 className="card-title">Verify with your device to open</h2>
                  <p className="muted text-sm" style={{ maxWidth: 440 }}>
                    Your browser will ask a passkey or security key registered to <strong>your</strong> account to confirm it is you —
                    for example with a fingerprint, face unlock or PIN on that device. BioLockDB receives only a signed confirmation, never
                    biometric data.
                  </p>
                  {unsupported ? (
                    <Alert tone="warning">{unsupported}</Alert>
                  ) : (
                    <button
                      className="btn btn-primary"
                      onClick={verifyAndOpen}
                      disabled={verification.busy || access.authenticator_count === 0}
                    >
                      <Fingerprint size={16} aria-hidden="true" />
                      {verification.busy ? "Verifying…" : verification.stage === "error" ? "Try again" : "Verify and open"}
                    </button>
                  )}
                  {access.authenticator_count === 0 && (
                    <p className="subtle">
                      <Link to="/security">Register an authenticator</Link> first.
                    </p>
                  )}
                  <div style={{ width: "100%", maxWidth: 460 }}>
                    <VerificationNotice stage={verification.stage} error={verification.error} />
                  </div>
                  {!isAdmin && record.sensitivity_level === "highly_sensitive" && (
                    <p className="subtle">This approval is single-use: once you open the record, a new request is needed to open it again.</p>
                  )}
                </>
              ) : access.state === "pending" ? (
                <>
                  <span className="lock-icon">
                    <Clock size={26} />
                  </span>
                  <h2 className="card-title">Waiting for approval</h2>
                  <p className="muted text-sm">
                    You requested access {formatRelative(access.request?.created_at)}. You will be able to verify and open the record once an
                    administrator approves it.
                  </p>
                  <button className="btn btn-secondary btn-sm" onClick={() => setCancelling(true)}>
                    Cancel request
                  </button>
                </>
              ) : (
                <>
                  <span className="lock-icon lock-icon--blocked">
                    <LockKeyhole size={26} />
                  </span>
                  <h2 className="card-title">Approval required</h2>
                  <p className="muted text-sm" style={{ maxWidth: 440 }}>
                    {level.description}
                  </p>
                  {access.request && access.request.status !== "pending" && (
                    <p className="text-sm">
                      Last request: <RequestStatusBadge status={access.request.status} />
                      {access.request.decision_note && <span className="muted"> — “{access.request.decision_note}”</span>}
                    </p>
                  )}
                  <button className="btn btn-primary" onClick={() => setRequesting(true)}>
                    Request access
                  </button>
                </>
              )}
            </div>
          )}
        </Card>

        <div className="stack-lg">
          {isProtected && (
            <Card title="How access is granted">
              <Requirements status={status.data} isAdmin={isAdmin} />
            </Card>
          )}
          <Card title="Details">
            <KeyValue
              items={[
                ["Record ID", <span className="mono">{record.id}</span>],
                ["Classification", level.label],
                ["Category", record.category],
                ["Customer", record.customer_id ? <span className="mono">{record.customer_id}</span> : "Not assigned"],
                ["Created", formatDateTime(record.created_at)],
                ["Last updated", formatDateTime(record.updated_at)],
              ]}
            />
            {!isProtected && (
              <p className="subtle" style={{ marginTop: 16 }}>
                <LockKeyholeOpen size={13} aria-hidden="true" /> {level.description}
              </p>
            )}
          </Card>
        </div>
      </div>

      {requesting && (
        <RequestAccessDialog
          record={record}
          onClose={() => setRequesting(false)}
          onSubmitted={() => {
            setRequesting(false);
            status.reload({ quiet: true });
          }}
        />
      )}
      {cancelling && (
        <ConfirmDialog
          title="Cancel this request?"
          description="The request will be withdrawn. You can submit a new one later."
          confirmLabel="Cancel request"
          tone="danger"
          busy={cancelBusy}
          onConfirm={cancelRequest}
          onClose={() => setCancelling(false)}
        />
      )}
    </div>
  );
}

/** Keyed by record id so moving between records starts from a clean, closed state. */
export default function RecordDetailPage() {
  const { id } = useParams();
  return <RecordDetail key={id} id={id} />;
}
