/**
 * GPA state. Everyone gets one GPA ("My GPA"): signed in, it's the most recent saved
 * GPA on the server; signed out, it's a draft in localStorage. Tapping "Log in to save"
 * stashes the draft; after login, if the account already has a GPA we ask which to keep.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { letterGradeToPoints } from "../lib/grades";
import { useAuth } from "./auth";
import { KEYS, readJSON } from "./storage";
import { hint, remember } from "../lib/hints";

const GPAContext = createContext(null);

// Layout hint only: how many rows the saved GPA had, so its skeleton is the same height.
export const rowHint = () => Math.min(Math.max(hint("gpaRows", 4), 1), 12);

let seq = 0;
export const newCourse = (c = {}) => ({
  id: `c-${Date.now().toString(36)}-${(seq++).toString(36)}`,
  title: c.title ?? "",
  credits: c.credits ?? "3",
  grade: c.grade ?? "A",
  isForMajor: c.isForMajor ?? false,
  isHidden: c.isHidden ?? false,
});

/** GPA over the visible courses (optionally only major ones), or null if none count. */
export function gpaOf(courses, majorOnly = false) {
  let credits = 0;
  let points = 0;
  for (const c of courses || []) {
    if (c.isHidden || (majorOnly && !c.isForMajor)) continue;
    const cr = parseFloat(c.credits);
    const p = letterGradeToPoints(c.grade);
    if (!Number.isFinite(cr) || cr <= 0 || p == null) continue;
    credits += cr;
    points += cr * p;
  }
  return credits > 0 ? { gpa: points / credits, credits } : null;
}

const fmt = (g) => (g ? g.gpa.toFixed(2) : "0.00");
const sameCourses = (a, b) => {
  const strip = (l) => JSON.stringify((l || []).map(({ title, credits, grade, isForMajor, isHidden }) => [title, String(credits), grade, !!isForMajor, !!isHidden]));
  return strip(a) === strip(b);
};

export function GPAProvider({ children }) {
  const { user, loading: authLoading } = useAuth();
  const [courses, setCourses] = useState(() => readJSON(localStorage, KEYS.gpaDraft, null)?.courses ?? []);
  const [saved, setSaved] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(null); // { draft: courses } while asking
  const [hidden, setHidden] = useState(() => readJSON(localStorage, KEYS.gpaHidden, { overall: false, major: false }));
  const loadedFor = useRef(null);
  // whose saved GPA is on screen; until it matches the signed-in user the page shows its skeleton
  const [shownFor, setShownFor] = useState(null);

  useEffect(() => {
    localStorage.setItem(KEYS.gpaHidden, JSON.stringify(hidden));
  }, [hidden]);

  // Guest draft follows every edit. Never while signed in, and never in the render where
  // someone just logged out: courses still holds their saved GPA until the effect below
  // clears it, and loadedFor still names them, so that commit must not write a "guest" draft.
  useEffect(() => {
    if (authLoading || user || loadedFor.current != null) return;
    if (courses.length) localStorage.setItem(KEYS.gpaDraft, JSON.stringify({ courses }));
    else localStorage.removeItem(KEYS.gpaDraft);
  }, [courses, user, authLoading]);

  const fetchSaved = useCallback(async () => {
    // newest first, and only the newest is used
    const list = await api("/api/grades/gpa/saved?limit=1");
    const latest = [...(list || [])].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] || null;
    setSaved(latest);
    remember("gpaRows", (latest?.courses || []).length || 4);
    return latest;
  }, []);

  // On sign-in: load the saved GPA, then deal with a stashed guest draft if there is one.
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      if (loadedFor.current != null) {
        // just logged out
        setSaved(null);
        setCourses([]);
      }
      loadedFor.current = null;
      return;
    }
    if (loadedFor.current === user.id) return;
    loadedFor.current = user.id;
    const pending = readJSON(localStorage, KEYS.gpaPending, null);
    localStorage.removeItem(KEYS.gpaDraft);
    setLoading(true);
    fetchSaved()
      .then((latest) => {
        const latestCourses = (latest?.courses || []).map((c) => ({ ...newCourse(), ...c }));
        if (pending?.courses?.length) {
          localStorage.removeItem(KEYS.gpaPending);
          if (latest && !sameCourses(latestCourses, pending.courses)) {
            setCourses(latestCourses);
            setConflict({ draft: pending.courses });
            return;
          }
          setCourses(pending.courses);
          return;
        }
        setCourses(latestCourses);
      })
      .catch(() => {})
      .finally(() => {
        setLoading(false);
        setShownFor(user.id);
      });
  }, [user, authLoading, fetchSaved]);

  const ready = !authLoading && (!user || shownFor === user.id);
  const overall = useMemo(() => gpaOf(courses), [courses]);
  const major = useMemo(() => gpaOf(courses, true), [courses]);
  const dirty = useMemo(() => !sameCourses(courses, saved?.courses || []), [courses, saved]);

  const save = useCallback(
    async (list = courses) => {
      const payload = {
        name: "My GPA",
        overallGPA: fmt(gpaOf(list)),
        majorGPA: fmt(gpaOf(list, true)),
        courses: list,
      };
      setSaving(true);
      try {
        if (saved?.id) await api(`/api/grades/gpa/${saved.id}`, { method: "PUT", json: payload });
        else await api("/api/grades/gpa/save", { method: "POST", json: payload });
        await fetchSaved();
      } finally {
        setSaving(false);
      }
    },
    [courses, saved, fetchSaved]
  );

  const resolveConflict = useCallback(
    async (choice) => {
      const draft = conflict?.draft;
      setConflict(null);
      if (choice === "draft" && draft) {
        setCourses(draft);
        await save(draft);
      }
    },
    [conflict, save]
  );

  const stashForLogin = useCallback(() => {
    if (courses.length) localStorage.setItem(KEYS.gpaPending, JSON.stringify({ courses, at: Date.now() }));
  }, [courses]);

  const discard = useCallback(() => {
    setCourses((saved?.courses || []).map((c) => ({ ...newCourse(), ...c })));
  }, [saved]);

  const actions = useMemo(
    () => ({
      add: (c) => setCourses((l) => [...l, newCourse(c)]),
      update: (id, patch) => setCourses((l) => l.map((c) => (c.id === id ? { ...c, ...patch } : c))),
      remove: (id) => setCourses((l) => l.filter((c) => c.id !== id)),
      clear: () => setCourses([]),
      toggleHidden: (which) => setHidden((h) => ({ ...h, [which]: !h[which] })),
    }),
    []
  );

  const value = useMemo(
    () => ({
      courses,
      setCourses,
      saved,
      loading,
      ready,
      saving,
      dirty,
      overall,
      major,
      hidden,
      conflict,
      save,
      discard,
      resolveConflict,
      stashForLogin,
      ...actions,
    }),
    [courses, saved, loading, ready, saving, dirty, overall, major, hidden, conflict, save, discard, resolveConflict, stashForLogin, actions]
  );

  return <GPAContext.Provider value={value}>{children}</GPAContext.Provider>;
}

export const useGPA = () => useContext(GPAContext);
