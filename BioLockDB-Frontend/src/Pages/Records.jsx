import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Database, Search, SearchX } from "lucide-react";
import { useAsync, useDebounced } from "../hooks/useAsync";
import { recordsApi } from "../services/api";
import { formatDate } from "../lib/format";
import { ACCESS_STATE, SENSITIVITY, SENSITIVITY_LEVELS } from "../lib/labels";
import RequestAccessDialog from "./RequestAccessDialog";
import {
  AccessStateBadge,
  Card,
  EmptyState,
  LoadError,
  PageHeader,
  Pagination,
  SensitivityBadge,
  SkeletonRows,
} from "../Components/ui";

const PAGE_SIZE_KEY = "biolock-page-size";

/** Record explorer for standard users: metadata only; payloads open on the detail page. */
export default function Records() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [requesting, setRequesting] = useState(null);
  // The search text lives in the URL so the top-bar search, reloads and back/forward agree.
  const search = params.get("q") || "";
  const q = useDebounced(search.trim(), 350);
  const filters = {
    sensitivity: params.get("sensitivity") || "",
    category: params.get("category") || "",
    state: params.get("state") || "",
    dir: params.get("dir") === "asc" ? "asc" : "desc",
    page: Number(params.get("page")) || 1,
    page_size: Number(params.get("page_size")) || Number(localStorage.getItem(PAGE_SIZE_KEY)) || 25,
  };

  const setFilter = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };

  const categories = useAsync(() => recordsApi.categories(), []);
  const list = useAsync(
    () => recordsApi.list({ ...filters, q: q || undefined }),
    [q, filters.sensitivity, filters.category, filters.state, filters.dir, filters.page, filters.page_size],
  );
  const records = list.data?.records || [];
  const filtered = Boolean(q || filters.sensitivity || filters.category || filters.state);

  return (
    <div className="stack-lg">
      <PageHeader
        title="Record explorer"
        subtitle="Banking records for the customer accounts assigned to you. Lists show metadata only; open a record to see its contents."
      />

      <Card flush>
        <div className="toolbar">
          <label className="search-input">
            <Search size={16} aria-hidden="true" />
            <input
              className="input"
              type="search"
              placeholder="Record name or customer ID (starts with)"
              aria-label="Search by record name or customer ID prefix"
              value={search}
              onChange={(event) => setFilter("q", event.target.value)}
            />
          </label>
          <select
            className="select"
            aria-label="Classification"
            value={filters.sensitivity}
            onChange={(event) => setFilter("sensitivity", event.target.value)}
          >
            <option value="">All classifications</option>
            {SENSITIVITY_LEVELS.map((level) => (
              <option key={level} value={level}>
                {SENSITIVITY[level].label}
              </option>
            ))}
          </select>
          <select
            className="select"
            aria-label="Category"
            value={filters.category}
            onChange={(event) => setFilter("category", event.target.value)}
          >
            <option value="">All categories</option>
            {(categories.data?.categories || []).map((category) => (
              <option key={category}>{category}</option>
            ))}
          </select>
          <select
            className="select"
            aria-label="Access state"
            value={filters.state}
            onChange={(event) => setFilter("state", event.target.value)}
          >
            <option value="">Any access state</option>
            {Object.entries(ACCESS_STATE).map(([value, item]) => (
              <option key={value} value={value}>
                {item.label}
              </option>
            ))}
          </select>
          <span className="toolbar-spacer" />
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setFilter("dir", filters.dir === "asc" ? "" : "asc")}
            aria-label={filters.dir === "asc" ? "Sorted oldest first; switch to newest first" : "Sorted newest first; switch to oldest first"}
          >
            {filters.dir === "asc" ? <ArrowUpNarrowWide size={15} /> : <ArrowDownWideNarrow size={15} />}
            {filters.dir === "asc" ? "Oldest first" : "Newest first"}
          </button>
        </div>

        {list.error ? (
          <div className="card-body">
            <LoadError error={list.error} onRetry={list.reload} />
          </div>
        ) : !list.loading && !records.length ? (
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No records match these filters"
              action={
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => setParams({}, { replace: true })}
                >
                  Clear filters
                </button>
              }
            >
              Search matches the start of a record name (for example TXN0001) or a customer ID.
            </EmptyState>
          ) : (
            <EmptyState icon={Database} title="No records in your scope">
              An administrator has not assigned any customer accounts to you yet.
            </EmptyState>
          )
        ) : (
          <div className="table-wrap" aria-busy={list.loading}>
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>Record</th>
                  <th>Customer</th>
                  <th>Category</th>
                  <th>Classification</th>
                  <th>Access</th>
                  <th>Created</th>
                  <th className="actions">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.loading && !records.length ? (
                  <SkeletonRows columns={7} />
                ) : (
                  records.map((record) => (
                    <tr key={record.id}>
                      <td data-label="Record">
                        <Link className="table-link mono" to={`/records/${record.id}`}>
                          {record.record_name}
                        </Link>
                      </td>
                      <td data-label="Customer">
                        <span className="mono">{record.customer_id || "—"}</span>
                      </td>
                      <td data-label="Category">{record.category}</td>
                      <td data-label="Classification">
                        <SensitivityBadge level={record.sensitivity_level} />
                      </td>
                      <td data-label="Access">
                        <AccessStateBadge state={record.access.state} />
                      </td>
                      <td data-label="Created">{formatDate(record.created_at)}</td>
                      <td data-label="" className="actions">
                        {record.access.state === "approval_required" ? (
                          <button className="btn btn-secondary btn-sm" onClick={() => setRequesting(record)}>
                            Request access
                          </button>
                        ) : (
                          <button className="btn btn-ghost btn-sm" onClick={() => navigate(`/records/${record.id}`)}>
                            {record.access.state === "verification_required" ? "Verify & open" : record.access.state === "pending" ? "View" : "Open"}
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

        {list.data && records.length > 0 && (
          <Pagination
            page={list.data.page}
            pageSize={list.data.page_size}
            total={list.data.total}
            capped={list.data.total_is_capped}
            pageRows={records.length}
            onPage={(page) => setFilter("page", String(page))}
            onPageSize={(size) => {
              localStorage.setItem(PAGE_SIZE_KEY, String(size));
              setFilter("page_size", String(size));
            }}
          />
        )}
      </Card>

      {requesting && (
        <RequestAccessDialog
          record={requesting}
          onClose={() => setRequesting(null)}
          onSubmitted={() => {
            setRequesting(null);
            list.reload({ quiet: true });
          }}
        />
      )}
    </div>
  );
}
