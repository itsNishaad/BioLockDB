import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { api } from "../services/api";

const Context = createContext(null);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("biolock-user"));
    } catch {
      return null;
    }
  });
  const login = async (identity, password) => {
    const { data } = await api.post("/auth/login", { identity, password });
    localStorage.setItem("biolock-token", data.token);
    localStorage.setItem("biolock-user", JSON.stringify(data.user));
    setUser(data.user);
    return data.user;
  };
  const register = async (payload) =>
    (await api.post("/auth/register", payload)).data;
  const updateProfile = useCallback(
    async (payload) => {
      const { data } = await api.patch(`/users/${user.id}/profile`, payload);
      localStorage.setItem("biolock-user", JSON.stringify(data.user));
      setUser(data.user);
      return data.user;
    },
    [user],
  );
  const logout = () => {
    localStorage.removeItem("biolock-token");
    localStorage.removeItem("biolock-user");
    setUser(null);
  };
  const value = useMemo(
    () => ({ user, login, register, updateProfile, logout }),
    [user, updateProfile],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(Context);
