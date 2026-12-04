import axios from "axios";

const TOKEN_KEY = "biolock-token";
export const SESSION_EXPIRED_EVENT = "biolock:session-expired";

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem("biolock-user"); // legacy cached profile from earlier versions
  },
};

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:4000/api",
  timeout: 20000,
});

api.interceptors.request.use((config) => {
  const token = tokenStore.get();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    error.code = error.response?.data?.code || error.code;
    error.message =
      error.response?.data?.error ||
      (error.code === "ECONNABORTED"
        ? "The server took too long to respond."
        : !error.response
          ? "Cannot reach the BioLockDB server. Check that the API is running."
          : "The request could not be completed.");
    // An expired or revoked session anywhere except the sign-in call ends the session.
    if (status === 401 && !error.config?.url?.startsWith("/auth/login")) {
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT, { detail: error.message }));
    }
    return Promise.reject(error);
  },
);

const data = (promise) => promise.then((response) => response.data);
const withAuthorization = (authorization) =>
  authorization ? { headers: { "X-Biometric-Authorization": authorization } } : {};

export const authApi = {
  login: (identity, password) => data(api.post("/auth/login", { identity, password })),
  register: (payload) => data(api.post("/auth/register", payload)),
  me: () => data(api.get("/auth/me")),
  logout: () => data(api.post("/auth/logout")),
};

export const dashboardApi = {
  summary: () => data(api.get("/dashboard")),
};

export const recordsApi = {
  list: (params) => data(api.get("/records", { params })),
  categories: () => data(api.get("/records/categories")),
  status: (id) => data(api.get(`/records/${id}/status`)),
  read: (id) => data(api.get(`/records/${id}`)),
  readProtected: (id, authorization) => data(api.post(`/records/${id}/access`, {}, withAuthorization(authorization))),
  create: (payload) => data(api.post("/records", payload)),
  update: (id, payload, authorization) => data(api.put(`/records/${id}`, payload, withAuthorization(authorization))),
  remove: (id, authorization) => data(api.delete(`/records/${id}`, withAuthorization(authorization))),
};

export const accessApi = {
  request: (record_id, request_reason) => data(api.post("/access/request", { record_id, request_reason })),
  requests: (params) => data(api.get("/access/requests", { params })),
  request_detail: (id) => data(api.get(`/access/requests/${id}`)),
  cancel: (id) => data(api.post(`/access/requests/${id}/cancel`)),
  decide: (id, payload) => data(api.patch(`/access/requests/${id}`, payload)),
  history: (params) => data(api.get("/access/history", { params })),
};

export const webauthnApi = {
  credentials: () => data(api.get("/webauthn/credentials")),
  registerOptions: (password) => data(api.post("/webauthn/register/options", { password })),
  registerVerify: (response, nickname) => data(api.post("/webauthn/register/verify", { response, nickname })),
  rename: (id, nickname) => data(api.patch(`/webauthn/credentials/${id}`, { nickname })),
  remove: (id, password) => data(api.delete(`/webauthn/credentials/${id}`, { data: { password } })),
  authenticationOptions: (record_id) => data(api.post("/webauthn/authenticate/options", { record_id })),
  authenticationVerify: (record_id, response) => data(api.post("/webauthn/authenticate/verify", { record_id, response })),
};

export const usersApi = {
  list: (params) => data(api.get("/users", { params })),
  get: (id) => data(api.get(`/users/${id}`)),
  create: (payload) => data(api.post("/users", payload)),
  update: (id, payload) => data(api.put(`/users/${id}`, payload)),
  setStatus: (id, account_status) => data(api.patch(`/users/${id}/status`, { account_status })),
  resetAuthenticators: (id) => data(api.delete(`/users/${id}/authenticators`)),
  updateProfile: (id, payload) => data(api.patch(`/users/${id}/profile`, payload)),
};

export const adminApi = {
  overview: () => data(api.get("/admin/overview")),
  security: () => data(api.get("/admin/security")),
  customers: (params) => data(api.get("/admin/customer-accounts", { params })),
  assignCustomer: (customerId, user_id) =>
    data(api.patch(`/admin/customer-accounts/${encodeURIComponent(customerId)}`, { user_id })),
  auditLogs: (params) => data(api.get("/admin/audit/logs", { params })),
  auditActions: () => data(api.get("/admin/audit/actions")),
};
