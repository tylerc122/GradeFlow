import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, googleLoginUrl } from "../lib/api";
import { clearUserData } from "./storage";

const AuthContext = createContext(null);
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const updateTimezone = useCallback(async (timezone) => {
    try {
      const r = await api("/api/users/timezone", { method: "PUT", json: { timezone } });
      setUser((u) => (u ? { ...u, timezone: r?.timezone ?? timezone } : u));
    } catch {
      /* not worth bothering anyone over */
    }
  }, []);

  useEffect(() => {
    let alive = true;
    api("/api/auth/me")
      .then((u) => {
        if (!alive) return;
        setUser(u);
        if (u && u.timezone !== tz()) updateTimezone(tz());
      })
      .catch(() => alive && setUser(null))
      .finally(() => alive && setLoading(false));

    // Google sign-in comes back with ?timezone_updated=...; tidy the URL.
    const params = new URLSearchParams(window.location.search);
    if (params.has("timezone_updated")) {
      params.delete("timezone_updated");
      const q = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (q ? `?${q}` : ""));
    }
    return () => {
      alive = false;
    };
  }, [updateTimezone]);

  const login = useCallback(async (email, password) => {
    const u = await api("/api/auth/login", { method: "POST", json: { email, password, timezone: tz() } });
    setUser(u);
    return u;
  }, []);

  const register = useCallback(async (name, email, password) => {
    const u = await api("/api/auth/register", { method: "POST", json: { name, email, password, timezone: tz() } });
    setUser(u);
    return u;
  }, []);

  const googleLogin = useCallback(() => {
    window.location.assign(googleLoginUrl(tz()));
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      clearUserData();
      setUser(null);
      window.location.assign("/");
    }
  }, []);

  /** After account deletion or an expired session: drop everything local. */
  const forget = useCallback(() => {
    clearUserData();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, register, googleLogin, logout, forget }),
    [user, loading, login, register, googleLogin, logout, forget]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
