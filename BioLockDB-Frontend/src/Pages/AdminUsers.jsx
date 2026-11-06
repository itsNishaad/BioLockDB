import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import Shell from "../components/Shell";
import Badge from "../components/Badge";
import { api } from "../services/api";

export default function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newUser, setNewUser] = useState({
    full_name: "",
    username: "",
    email: "",
    password: "",
    role: "user",
  });
  async function load() {
    try {
      const { data } = await api.get("/users");
      setUsers(data.users || []);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    // The loader updates state only after its asynchronous API response.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);
  const filtered = useMemo(
    () =>
      users.filter((u) =>
        `${u.full_name} ${u.username} ${u.email}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    [users, query],
  );
  async function changeRole(user, role) {
    setBusy(user.id);
    setError("");
    try {
      await api.put(`/users/${user.id}`, { full_name: user.full_name, role });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }
  async function toggleStatus(user) {
    const account_status =
      user.account_status === "active" ? "disabled" : "active";
    setBusy(user.id);
    setError("");
    try {
      await api.patch(`/users/${user.id}/status`, { account_status });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }
  async function createAccount(e) {
    e.preventDefault();
    setBusy("create");
    setError("");
    try {
      const { data } = await api.post("/auth/register", {
        full_name: newUser.full_name,
        username: newUser.username,
        email: newUser.email,
        password: newUser.password,
      });
      if (newUser.role === "admin")
        await api.put(`/users/${data.user.id}`, {
          full_name: data.user.full_name,
          role: "admin",
        });
      setNewUser({
        full_name: "",
        username: "",
        email: "",
        password: "",
        role: "user",
      });
      setCreateOpen(false);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Shell admin title="User management">
      <div className="welcome-row">
        <div>
          <h2>Registered users</h2>
          <p className="muted">
            Create accounts, assign roles and control account status.
          </p>
        </div>
        <button
          className="primary-btn"
          onClick={() => setCreateOpen(!createOpen)}
        >
          {createOpen ? "Close" : "Create user"}
        </button>
      </div>
      {createOpen && (
        <section className="panel">
          <form className="record-admin-form" onSubmit={createAccount}>
            <label className="field">
              <span>Full name</span>
              <input
                required
                value={newUser.full_name}
                onChange={(e) =>
                  setNewUser({ ...newUser, full_name: e.target.value })
                }
              />
            </label>
            <label className="field">
              <span>Username</span>
              <input
                required
                value={newUser.username}
                onChange={(e) =>
                  setNewUser({ ...newUser, username: e.target.value })
                }
              />
            </label>
            <label className="field">
              <span>Email</span>
              <input
                required
                type="email"
                value={newUser.email}
                onChange={(e) =>
                  setNewUser({ ...newUser, email: e.target.value })
                }
              />
            </label>
            <label className="field">
              <span>Temporary password (10+ characters)</span>
              <input
                required
                minLength={10}
                type="password"
                value={newUser.password}
                onChange={(e) =>
                  setNewUser({ ...newUser, password: e.target.value })
                }
              />
            </label>
            <label className="field">
              <span>Role</span>
              <select
                value={newUser.role}
                onChange={(e) =>
                  setNewUser({ ...newUser, role: e.target.value })
                }
              >
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <button className="primary-btn" disabled={busy === "create"}>
              {busy === "create" ? "Creating…" : "Create account"}
            </button>
          </form>
        </section>
      )}
      <section className="panel">
        <div className="filter-row">
          <div className="search-box">
            <Search size={16} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, username, or email"
            />
          </div>
          <span className="badge">{users.length} accounts</span>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>USER</th>
                <th>EMAIL</th>
                <th>ROLE</th>
                <th>STATUS</th>
                <th>CREATED</th>
                <th>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u) => (
                <tr key={u.id}>
                  <td>
                    <strong>{u.full_name}</strong>
                    <small>@{u.username}</small>
                  </td>
                  <td>{u.email}</td>
                  <td>
                    <select
                      className="table-select"
                      value={u.role}
                      disabled={busy === u.id}
                      onChange={(e) => changeRole(u, e.target.value)}
                    >
                      <option value="user">User</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                  <td>
                    <Badge
                      tone={u.account_status === "active" ? "good" : "warn"}
                    >
                      {u.account_status}
                    </Badge>
                  </td>
                  <td>{new Date(u.created_at).toLocaleDateString()}</td>
                  <td>
                    <button
                      className="row-action"
                      disabled={busy === u.id}
                      onClick={() => toggleStatus(u)}
                    >
                      {u.account_status === "active"
                        ? "Deactivate"
                        : "Activate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && !error && (
          <p className="empty-state">No users match your search.</p>
        )}
      </section>
    </Shell>
  );
}
