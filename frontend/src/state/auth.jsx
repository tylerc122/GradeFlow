import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { clearUserData } from "./storage";
import { broadcastAuth, onAuthEvent } from "./session-sync";

const AuthContext = createContext(null);

// Only a layout hint (no user data): lets the nav reserve the right slot before /me answers.
const HINT = "gf-signed-in";
export const wasSignedIn = () => {
  try {
    return localStorage.getItem(HINT) === "1";
  } catch {
    return false;
  }
};
const setHint = (on) => {
  try {
    if (on) localStorage.setItem(HINT, "1");
    else localStorage.removeItem(HINT);
  } catch {
    /* private mode */
  }
};
export const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const userRef = useRef(null);
  useEffect(() => {
    userRef.current = user;
    if (!loading) setHint(!!user);
  }, [user, loading]);

  /**
   * Someone else is (or nobody is) signed in now. Going from one account to a different one,
   * or to nobody, wipes this tab's drafts and reloads so nothing in memory survives either.
   * Guest to signed in keeps the draft, that's the "do the math, then log in to save" path.
   * Returns true when it's still the same person.
   */
  const adopt = useCallback((next) => {
    const prev = userRef.current;
    if (prev && (!next || next.id !== prev.id)) {
      clearUserData();
      userRef.current = null;
      setUser(null);
      window.location.assign(next ? "/dashboard" : "/");
      return false;
    }
    userRef.current = next;
    setUser(next);
    return true;
  }, []);

  /** Re-checks who the session cookie belongs to. Call before any save. */
  const verify = useCallback(async () => {
    try {
      return adopt(await api("/api/auth/me"));
    } catch (e) {
      if (e.status === 401 || e.status === 404) return adopt(null);
      return true; // offline or a server hiccup isn't a reason to throw work away
    }
  }, [adopt]);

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
        userRef.current = u;
        setUser(u);
        if (u) broadcastAuth({ type: "login", userId: u.id });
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

  // Other tabs logging in or out, and coming back to this tab after a while.
  useEffect(() => {
    const off = onAuthEvent((e) => {
      if (e.type === "logout") adopt(null);
      else if (e.type === "login" && e.userId !== userRef.current?.id) verify();
    });
    let last = 0;
    const recheck = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5000) return;
      last = Date.now();
      verify();
    };
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("focus", recheck);
    return () => {
      off();
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("focus", recheck);
    };
  }, [adopt, verify]);

  const login = useCallback(async (email, password) => {
    const u = await api("/api/auth/login", { method: "POST", json: { email, password, timezone: tz() } });
    userRef.current = u;
    setUser(u);
    broadcastAuth({ type: "login", userId: u?.id });
    return u;
  }, []);

  const register = useCallback(async (name, email, password) => {
    const u = await api("/api/auth/register", { method: "POST", json: { name, email, password, timezone: tz() } });
    userRef.current = u;
    setUser(u);
    broadcastAuth({ type: "login", userId: u?.id });
    return u;
  }, []);


  const logout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      clearUserData();
      broadcastAuth({ type: "logout" });
      userRef.current = null;
      setUser(null);
      window.location.assign("/");
    }
  }, []);

  /** After account deletion or an expired session: drop everything local. */
  const forget = useCallback(() => {
    clearUserData();
    broadcastAuth({ type: "logout" });
    userRef.current = null;
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, register, logout, forget, verify }),
    [user, loading, login, register, logout, forget, verify]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
