import { useState } from "react";
import { ContactRound, Search } from "lucide-react";
import { useToast } from "../context/ToastContext";
import { useAsync, useDebounced } from "../hooks/useAsync";
import { adminApi, usersApi } from "../services/api";
import { formatDate, formatNumber } from "../lib/format";
import Modal, { ConfirmDialog } from "../Components/Modal";
import { Field } from "../Components/forms";
import { Alert, Card, EmptyState, LoadError, PageHeader, Segmented, SkeletonRows } from "../Components/ui";

function AssignDialog({ customer, users, onClose, onSaved }) {
  const [userId, setUserId] = useState(customer.user_id ? String(customer.user_id) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    if (!userId) return setError("Choose a user.");
    setBusy(true);
    try {
      await adminApi.assignCustomer(customer.customer_id, Number(userId));
      onSaved();
    } catch (caught) {
      setError(caught.message);
      setBusy(false);
    }
  }
  return (
    <Modal
      title={customer.user_id ? "Reassign customer" : "Assign customer"}
      description={`${customer.customer_id} · ${formatNumber(customer.transaction_count)} records. The assigned user can see these records' metadata and request access to protected ones.`}
      onClose={onClose}
      busy={busy}
    >
      <form className="form" onSubmit={submit}>
        <Field as="select" label="Standard user" value={userId} onChange={(event) => setUserId(event.target.value)} error={error} autoFocus>
          <option value="">Choose a user…</option>
          {users.map((user) => (
            <option key={user.id} value={user.id} disabled={user.account_status !== "active"}>
              {user.full_name} (@{user.username}){user.account_status !== "active" ? " — disabled" : ""}
            </option>
          ))}
        </Field>
        {customer.user_id && <Alert tone="warning">The current owner, {customer.username}, will lose access to these records.</Alert>}
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save assignment"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function AdminCustomers() {
  const toast = useToast();
  const [view, setView] = useState("assigned");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const q = useDebounced(search.trim(), 300);
  const list = useAsync(
    () => (view === "assigned" ? adminApi.customers({ assigned: "true" }) : adminApi.customers({ q })),
    [view, q],
  );
  const users = useAsync(() => usersApi.list({ role: "user", page_size: 200 }), []);
  const customers = list.data?.customers || [];
  const refresh = () => list.reload({ quiet: true });

  async function unassign() {
    setBusy(true);
    try {
      await adminApi.assignCustomer(dialog.customer.customer_id, null);
      toast.success(`${dialog.customer.customer_id} unassigned.`);
      setDialog(null);
      refresh();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-lg">
      <PageHeader
        title="Customer assignments"
        subtitle="Link each customer account to the standard user who owns it. PostgreSQL row-level security uses these links to decide which records a user can see."
      />
      <Card flush>
        <div className="toolbar">
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "assigned", label: "Assigned" },
              { value: "search", label: "Find a customer" },
            ]}
          />
          {view === "search" && (
            <label className="search-input">
              <Search size={16} aria-hidden="true" />
              <input
                className="input"
                type="search"
                placeholder="Customer ID, e.g. CUST0157"
                aria-label="Customer ID prefix"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                autoFocus
              />
            </label>
          )}
        </div>
        {list.error ? (
          <div className="card-body">
            <LoadError error={list.error} onRetry={list.reload} />
          </div>
        ) : !list.loading && !customers.length ? (
          <EmptyState icon={ContactRound} title={view === "assigned" ? "No customers assigned yet" : list.data?.message || "No matching customers"}>
            {view === "assigned" ? "Use Find a customer to link a customer account to a user." : list.data?.message ? "" : "Customer IDs are matched from the start."}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="num">Records</th>
                  <th>Assigned to</th>
                  <th>Since</th>
                  <th className="actions">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.loading && !customers.length ? (
                  <SkeletonRows columns={5} />
                ) : (
                  customers.map((customer) => (
                    <tr key={customer.customer_id}>
                      <td data-label="Customer">
                        <span className="mono cell-primary">{customer.customer_id}</span>
                      </td>
                      <td data-label="Records" className="num">
                        {formatNumber(customer.transaction_count)}
                      </td>
                      <td data-label="Assigned to">
                        {customer.user_id ? (
                          <div>
                            <span className="cell-primary">{customer.full_name}</span>
                            <span className="cell-meta">@{customer.username}</span>
                          </div>
                        ) : (
                          <span className="subtle">Unassigned</span>
                        )}
                      </td>
                      <td data-label="Since">{customer.assigned_at ? formatDate(customer.assigned_at) : "—"}</td>
                      <td data-label="" className="actions">
                        <button
                          className="btn btn-secondary btn-sm"
                          disabled={!users.data}
                          onClick={() => setDialog({ type: "assign", customer })}
                        >
                          {customer.user_id ? "Reassign" : "Assign"}
                        </button>
                        {customer.user_id && (
                          <button className="btn btn-ghost btn-sm" onClick={() => setDialog({ type: "unassign", customer })}>
                            Unassign
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {users.error && <LoadError error={users.error} onRetry={users.reload} />}

      {dialog?.type === "assign" && (
        <AssignDialog
          customer={dialog.customer}
          users={users.data?.users || []}
          onClose={() => setDialog(null)}
          onSaved={() => {
            toast.success(`${dialog.customer.customer_id} assigned.`);
            setDialog(null);
            refresh();
          }}
        />
      )}
      {dialog?.type === "unassign" && (
        <ConfirmDialog
          title={`Unassign ${dialog.customer.customer_id}?`}
          description={`${dialog.customer.username} will no longer see this customer's records. Their approved requests for these records stop working.`}
          confirmLabel="Unassign"
          tone="danger"
          busy={busy}
          onConfirm={unassign}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
