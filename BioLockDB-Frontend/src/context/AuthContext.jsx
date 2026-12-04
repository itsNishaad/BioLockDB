import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { SESSION_EXPIRED_EVENT, authApi, tokenStore, usersApi } from "../services/api";

const AuthContext = createContext(null);

/**
 * Session state. The user profile is always loaded from the server (GET /auth/me); nothing
 * about the user's role is trusted from local storage. Authorization is enforced server-side.
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState(() => (tokenStore.get() ? "checking" : "signed-out"));
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (status !== "checking") return;
    let active = true;
    authApi
      .me()
      .then(({ user: profile }) => {
        if (!active) return;
        setUser(profile);
        setStatus("signed-in");
      })
      .catch(() => {
        if (!active) return;
        tokenStore.clear();
        setStatus("signed-out");
      });
    return () => {
      active = false;
    };
  }, [status]);

  useEffect(() => {
    const expire = (event) => {
      tokenStore.clear();
      setUser(null);
      setStatus("signed-out");
      setNotice(event.detail || "Your session has ended. Sign in again.");
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expire);
  }, []);

  const login = useCallback(async (identity, password) => {
    const result = await authApi.login(identity, password);
    tokenStore.set(result.token);
    setUser(result.user);
    setStatus("signed-in");
    setNotice("");
    return result.user;
  }, []);

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => {});
    tokenStore.clear();
    setUser(null);
    setStatus("signed-out");
  }, []);

  const updateProfile = useCallback(
    async (payload) => {
      const { user: updated } = await usersApi.updateProfile(user.id, payload);
      setUser((current) => ({ ...current, ...updated }));
      return updated;
    },
    [user],
  );

  const value = useMemo(
    () => ({
      user,
      status,
      notice,
      clearNotice: () => setNotice(""),
      login,
      logout,
      register: authApi.register,
      updateProfile,
    }),
    [user, status, notice, login, logout, updateProfile],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);
