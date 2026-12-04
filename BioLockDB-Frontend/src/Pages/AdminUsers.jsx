import { useState } from "react";
import { Search, UserPlus, Users } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useAsync, useDebounced } from "../hooks/useAsync";
import { usersApi } from "../services/api";
import { formatDate, formatDateTime, formatNumber, formatRelative } from "../lib/format";
import { REQUEST_STATUS, ROLE_LABEL } from "../lib/labels";
import { passwordIsValid } from "../lib/password";
import ActivityList from "../Components/ActivityList";
import Modal, { ConfirmDialog } from "../Components/Modal";
import { Field, PasswordField, PasswordRules } from "../Components/forms";
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  KeyValue,
  LoadError,
  Loading,
  PageHeader,
  Pagination,
  SkeletonRows,
} from "../Components/ui";

const StatusBadge = ({ status }) =>
  status === "active" ? <Badge tone="success">Active</Badge> : <Badge tone="danger">Disabled</Badge>;
const RoleBadge = ({ role }) => (role === "admin" ? <Badge tone="primary">Administrator</Badge> : <Badge>Standard user</Badge>);

function CreateUserDialog({ onClose, onCreated }) {
  const [form, setForm] = useState({ full_name: "", username: "", email: "", password: "", role: "user" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  async function submit(event) {
    event.preventDefault();
    if (!form.full_name.trim() || !form.username.trim() || !form.email.trim()) return setError("Complete every field.");
    if (!passwordIsValid(form.password, form.username)) return setError("The temporary password does not meet every requirement.");
    setBusy(true);
    setError("");
    try {
      const { user } = await usersApi.create({ ...form, full_name: form.full_name.trim(), username: form.username.trim(), email: form.email.trim() });
      onCreated(user);
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Create user" description="Share the temporary password with the person through a separate, secure channel." onClose={onClose} busy={busy} wide>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Full name" value={form.full_name} onChange={set("full_name")} maxLength={160} autoFocus />
          <Field label="Username" value={form.username} onChange={set("username")} maxLength={40} hint="3–40 letters, numbers, dots, dashes or underscores." />
          <Field label="Email" type="email" value={form.email} onChange={set("email")} maxLength={254} />
          <Field as="select" label="Role" value={form.role} onChange={set("role")}>
            <option value="user">Standard user</option>
            <option value="admin">Administrator</option>
          </Field>
          <div className="span-2">
            <PasswordField label="Temporary password" value={form.password} onChange={set("password")} autoComplete="new-password" maxLength={128} />
          </div>
        </div>
        <PasswordRules password={form.password} username={form.username} />
        {form.role === "admin" && (
          <Alert tone="warning">Administrators can view all record metadata, decide access requests and change other accounts.</Alert>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Creating…" : "Create user"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EditUserDialog({ user, isSelf, onClose, onSaved }) {
  const [form, setForm] = useState({ full_name: user.full_name, email: user.email, role: user.role });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await usersApi.update(user.id, { full_name: form.full_name.trim(), email: form.email.trim(), role: form.role });
      onSaved();
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={`Edit ${user.username}`} onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit}>
        <Field label="Full name" value={form.full_name} maxLength={160} onChange={(event) => setForm({ ...form, full_name: event.target.value })} />
        <Field label="Email" type="email" value={form.email} maxLength={254} onChange={(event) => setForm({ ...form, email: event.target.value })} />
        <Field
          as="select"
          label="Role"
          value={form.role}
          disabled={isSelf}
          hint={isSelf ? "You cannot change your own role." : "Role changes take effect on the user's next request."}
          onChange={(event) => setForm({ ...form, role: event.target.value })}
        >
          <option value="user">Standard user</option>
          <option value="admin">Administrator</option>
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function UserDetail({ userId, currentUserId, onClose, onChanged }) {
  const toast = useToast();
  const detail = useAsync(() => usersApi.get(userId), [userId]);
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isSelf = String(userId) === String(currentUserId);
  const data = detail.data;

  const refresh = () => {
    detail.reload({ quiet: true });
    onChanged();
  };

  async function confirmAction() {
    setBusy(true);
    setError("");
    try {
      if (dialog === "status") {
        const next = data.user.account_status === "active" ? "disabled" : "active";
        await usersApi.setStatus(userId, next);
        toast.success(next === "active" ? "Account enabled." : "Account disabled. Existing sessions stop working immediately.");
      } else if (dialog === "reset") {
        const { removed } = await usersApi.resetAuthenticators(userId);
        toast.success(`${removed} authenticator${removed === 1 ? "" : "s"} removed.`);
      }
      setDialog(null);
      refresh();
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  }

  if (dialog === "edit")
    return (
      <EditUserDialog
        user={data.user}
        isSelf={isSelf}
        onClose={() => setDialog(null)}
        onSaved={() => {
          toast.success("User updated.");
          setDialog(null);
          refresh();
        }}
      />
    );
  if (dialog === "status" || dialog === "reset") {
    const disabling = data.user.account_status === "active";
    return (
      <ConfirmDialog
        title={dialog === "reset" ? "Reset authenticators?" : disabling ? "Disable this account?" : "Enable this account?"}
        description={
          dialog === "reset"
            ? `All ${data.authenticators.length} authenticators registered to ${data.user.username} will be removed, along with any unused authorizations. Use this when a device is lost. The user must register a new one before opening protected records.`
            : disabling
              ? `${data.user.username} will be signed out and unable to sign in until the account is enabled again.`
              : `${data.user.username} will be able to sign in again.`
        }
        confirmLabel={dialog === "reset" ? "Remove authenticators" : disabling ? "Disable account" : "Enable account"}
        tone={dialog === "reset" || disabling ? "danger" : "primary"}
        busy={busy}
        error={error}
        onConfirm={confirmAction}
        onClose={() => {
          setDialog(null);
          setError("");
        }}
      />
    );
  }

  return (
    <Modal title={data ? data.user.full_name : "User"} description={data ? `@${data.user.username}` : undefined} onClose={onClose} wide>
      {detail.loading && !data ? (
        <Loading />
      ) : detail.error ? (
        <LoadError error={detail.error} onRetry={detail.reload} />
      ) : (
        <div className="stack-lg">
          <div className="row">
            <RoleBadge role={data.user.role} />
            <StatusBadge status={data.user.account_status} />
            {isSelf && <Badge>You</Badge>}
            <span className="toolbar-spacer" style={{ flex: 1 }} />
            <button className="btn btn-secondary btn-sm" onClick={() => setDialog("edit")}>
              Edit
            </button>
            {!isSelf && (
              <button
                className={`btn btn-sm ${data.user.account_status === "active" ? "btn-danger" : "btn-secondary"}`}
                onClick={() => setDialog("status")}
              >
                {data.user.account_status === "active" ? "Disable" : "Enable"}
              </button>
            )}
          </div>
          <section className="drawer-section">
            <KeyValue
              items={[
                ["Email", data.user.email],
                ["Created", formatDateTime(data.user.created_at)],
                ["Last sign-in", data.user.last_login_at ? formatDateTime(data.user.last_login_at) : "Never"],
                [
                  "Requests",
                  Object.keys(data.request_summary).length
                    ? Object.entries(data.request_summary)
                        .map(([status, n]) => `${n} ${REQUEST_STATUS[status]?.label.toLowerCase() || status}`)
                        .join(" · ")
                    : "None",
                ],
              ]}
            />
          </section>
          <section className="drawer-section">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h3>Authenticators ({data.authenticators.length})</h3>
              {!isSelf && data.authenticators.length > 0 && (
                <button className="btn btn-danger btn-sm" onClick={() => setDialog("reset")}>
                  Reset authenticators
                </button>
              )}
            </div>
            {data.authenticators.length ? (
              <ul className="list">
                {data.authenticators.map((credential) => (
                  <li className="list-item" key={credential.id} style={{ paddingInline: 0 }}>
                    <div className="list-item-main">
                      <span className="cell-primary">{credential.nickname || "Unnamed authenticator"}</span>
                      <span className="cell-meta">
                        Added {formatDate(credential.created_at)} ·{" "}
                        {credential.last_used_at ? `last used ${formatRelative(credential.last_used_at)}` : "no recorded use"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted text-sm">No authenticators registered.</p>
            )}
          </section>
          {data.user.role === "user" && (
            <section className="drawer-section">
              <h3>Assigned customer accounts ({data.customers.length})</h3>
              {data.customers.length ? (
                <KeyValue
                  items={data.customers.map((customer) => [
                    <span className="mono">{customer.customer_id}</span>,
                    `${formatNumber(customer.transaction_count)} records · assigned ${formatDate(customer.assigned_at)}`,
                  ])}
                />
              ) : (
                <p className="muted text-sm">None. Assign customers from Customer assignments.</p>
              )}
            </section>
          )}
          <section className="drawer-section">
            <h3>Recent activity</h3>
            <div className="card">
              <ActivityList events={data.activity} />
            </div>
          </section>
        </div>
      )}
    </Modal>
  );
}

export default function AdminUsers() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);
  const q = useDebounced(search.trim(), 300);
  const list = useAsync(
    () => usersApi.list({ q: q || undefined, role: role || undefined, status: status || undefined, page, page_size: 25 }),
    [q, role, status, page],
  );
  const users = list.data?.users || [];

  return (
    <div className="stack-lg">
      <PageHeader
        title="Users"
        subtitle="Accounts, roles and authenticators. Every change here is recorded in the audit log."
        actions={
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            <UserPlus size={16} aria-hidden="true" /> Create user
          </button>
        }
      />
      <Card flush>
        <div className="toolbar">
          <label className="search-input">
            <Search size={16} aria-hidden="true" />
            <input
              className="input"
              type="search"
              placeholder="Name, username or email"
              aria-label="Search users"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <select className="select" aria-label="Role" value={role} onChange={(event) => { setRole(event.target.value); setPage(1); }}>
            <option value="">All roles</option>
            <option value="user">Standard users</option>
            <option value="admin">Administrators</option>
          </select>
          <select className="select" aria-label="Status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>
        {list.error ? (
          <div className="card-body">
            <LoadError error={list.error} onRetry={list.reload} />
          </div>
        ) : !list.loading && !users.length ? (
          <EmptyState icon={Users} title="No users match these filters" />
        ) : (
          <div className="table-wrap">
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th className="num">Authenticators</th>
                  <th className="num">Customers</th>
                  <th>Last sign-in</th>
                  <th className="actions">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.loading && !users.length ? (
                  <SkeletonRows columns={7} />
                ) : (
                  users.map((user) => (
                    <tr key={user.id}>
                      <td data-label="User">
                        <div>
                          <span className="cell-primary">
                            {user.full_name}
                            {String(user.id) === String(me.id) && <span className="subtle"> (you)</span>}
                          </span>
                          <span className="cell-meta">
                            @{user.username} · {user.email}
                          </span>
                        </div>
                      </td>
                      <td data-label="Role">
                        <RoleBadge role={user.role} />
                      </td>
                      <td data-label="Status">
                        <StatusBadge status={user.account_status} />
                      </td>
                      <td data-label="Authenticators" className="num">
                        {user.authenticator_count}
                      </td>
                      <td data-label="Customers" className="num">
                        {user.role === "admin" ? "—" : user.customer_count}
                      </td>
                      <td data-label="Last sign-in" title={formatDateTime(user.last_login_at)}>
                        {user.last_login_at ? formatRelative(user.last_login_at) : "Never"}
                      </td>
                      <td data-label="" className="actions">
                        <button className="btn btn-ghost btn-sm" onClick={() => setSelected(user.id)}>
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
        {list.data && users.length > 0 && (
          <Pagination page={list.data.page} pageSize={list.data.page_size} total={list.data.total} onPage={setPage} />
        )}
      </Card>
      <p className="subtle">
        {ROLE_LABEL.admin}s cannot change their own role or status, and PostgreSQL keeps at least one active administrator at all times.
      </p>

      {creating && (
        <CreateUserDialog
          onClose={() => setCreating(false)}
          onCreated={(user) => {
            setCreating(false);
            toast.success(`User ${user.username} created.`);
            list.reload({ quiet: true });
          }}
        />
      )}
      {selected && (
        <UserDetail
          userId={selected}
          currentUserId={me.id}
          onClose={() => setSelected(null)}
          onChanged={() => list.reload({ quiet: true })}
        />
      )}
    </div>
  );
}
