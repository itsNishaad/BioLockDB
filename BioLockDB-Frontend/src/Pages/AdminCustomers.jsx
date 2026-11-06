import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import Shell from "../components/Shell";
import { api } from "../services/api";

export default function AdminCustomers() {
  const [users, setUsers] = useState([]);
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    api
      .get("/users")
      .then(({ data }) => setUsers(data.users || []))
      .catch((e) => setError(e.message));
  }, []);

  async function searchCustomers(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    setSearched(true);
    try {
      const { data } = await api.get("/admin/customer-accounts", {
        params: { q: query.trim() },
      });
      setCustomers(data.customers || []);
      if (data.message) setNotice(data.message);
      else if (!data.customers?.length)
        setNotice("No matching imported customer IDs were found.");
    } catch (e) {
      setError(e.message);
    }
  }

  async function saveAssignment(customer, userId) {
    setBusy(customer.customer_id);
    setError("");
    setNotice("");
    try {
      await api.patch(
        `/admin/customer-accounts/${encodeURIComponent(customer.customer_id)}`,
        { user_id: userId || null },
      );
      const { data } = await api.get("/admin/customer-accounts", {
        params: { q: query.trim() },
      });
      setCustomers(data.customers || []);
      setNotice(
        userId
          ? `${customer.customer_id} is now assigned to the selected user.`
          : `${customer.customer_id} is unassigned.`,
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <Shell admin title="Customer access">
      <div className="welcome-row">
        <div>
          <h2>Customer access assignments</h2>
          <p className="muted">
            Assign imported customer IDs to BioLockDB users. Users can access
            only transactions belonging to their assigned customers.
          </p>
        </div>
      </div>
      <section className="panel">
        <form className="record-admin-form" onSubmit={searchCustomers}>
          <label className="field">
            <span>Search customer ID</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="For example, CUST015796"
              minLength={3}
            />
          </label>
          <button className="outline-btn" type="submit">
            <Search size={16} /> Search
          </button>
        </form>
        {error && <div className="form-error">{error}</div>}
        {notice && <p className="muted">{notice}</p>}
        {searched && customers.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>CUSTOMER ID</th>
                  <th>TRANSACTIONS</th>
                  <th>ASSIGNED USER</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((customer) => (
                  <CustomerRow
                    key={`${customer.customer_id}:${customer.user_id || ""}`}
                    customer={customer}
                    users={users}
                    busy={busy === customer.customer_id}
                    onSave={saveAssignment}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Shell>
  );
}

function CustomerRow({ customer, users, busy, onSave }) {
  const [userId, setUserId] = useState(customer.user_id?.toString() || "");
  return (
    <tr>
      <td>{customer.customer_id}</td>
      <td>{Number(customer.transaction_count).toLocaleString()}</td>
      <td>
        <select
          className="table-select"
          value={userId}
          onChange={(event) => setUserId(event.target.value)}
        >
          <option value="">Unassigned</option>
          {users.map((user) => (
            <option key={user.id} value={user.id}>
              {user.full_name} ({user.username})
            </option>
          ))}
        </select>
      </td>
      <td>
        <button
          className="outline-btn"
          disabled={busy}
          onClick={() => onSave(customer, userId)}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </td>
    </tr>
  );
}
