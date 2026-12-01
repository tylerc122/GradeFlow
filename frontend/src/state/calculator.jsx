/**
 * Calculator state. One provider instance backs the /calculator flow (persisted to
 * sessionStorage so a refresh doesn't wipe your work); the saved-calculation page
 * mounts its own instance, so opening a saved calc never clobbers an in-progress one.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { emptyCalcState } from "../lib/calculation";
import { scoreKey } from "../lib/grades";
import { KEYS, readJSON } from "./storage";

const CalcContext = createContext(null);

export function CalcProvider({ children, initial, persist = false }) {
  const [state, setState] = useState(() => {
    if (initial) return initial;
    if (persist) {
      const saved = readJSON(sessionStorage, KEYS.calc, null);
      if (saved?.calc) return { ...emptyCalcState(), ...saved.calc };
    }
    return emptyCalcState();
  });
  const [step, setStep] = useState(() => (persist ? readJSON(sessionStorage, KEYS.calc, null)?.step ?? 0 : 3));
  const [parsed, setParsed] = useState(() => (persist ? readJSON(sessionStorage, KEYS.calc, null)?.parsed ?? null : null));
  const [uncategorized, setUncategorized] = useState(() =>
    persist ? readJSON(sessionStorage, KEYS.calc, null)?.uncategorized ?? [] : []
  );

  useEffect(() => {
    if (!persist) return;
    const id = setTimeout(() => {
      try {
        sessionStorage.setItem(KEYS.calc, JSON.stringify({ calc: state, step, parsed, uncategorized }));
      } catch {
        /* storage full; not fatal */
      }
    }, 150);
    return () => clearTimeout(id);
  }, [persist, state, step, parsed, uncategorized]);

  const patch = useCallback((p) => setState((s) => ({ ...s, ...(typeof p === "function" ? p(s) : p) })), []);

  const actions = useMemo(
    () => ({
      patch,
      setCategories: (categories) =>
        patch((s) => ({ categories: typeof categories === "function" ? categories(s.categories) : categories })),
      toggleWhatIf: () => patch((s) => ({ whatIfMode: !s.whatIfMode })),
      setHypotheticalScore: (categoryName, assignment, raw) =>
        patch((s) => {
          const key = scoreKey(categoryName, assignment.name);
          const next = { ...s.hypotheticalScores };
          if (raw === null) delete next[key];
          else next[key] = { score: raw, numericScore: raw === "" ? null : parseFloat(raw) };
          return { hypotheticalScores: next };
        }),
      toggleHidden: (categoryName, assignmentName) =>
        patch((s) => {
          const key = scoreKey(categoryName, assignmentName);
          return {
            hiddenAssignments: s.hiddenAssignments.includes(key)
              ? s.hiddenAssignments.filter((k) => k !== key)
              : [...s.hiddenAssignments, key],
          };
        }),
      addHypothetical: (a) => patch((s) => ({ hypotheticalAssignments: [...s.hypotheticalAssignments, a] })),
      removeAssignment: (categoryName, assignmentName) =>
        patch((s) => {
          const key = scoreKey(categoryName, assignmentName);
          const hs = { ...s.hypotheticalScores };
          delete hs[key];
          return {
            categories: s.categories.map((c) =>
              c.name === categoryName
                ? { ...c, assignments: (c.assignments || []).filter((a) => a.name !== assignmentName) }
                : c
            ),
            hypotheticalAssignments: s.hypotheticalAssignments.filter(
              (a) => !(a.categoryName === categoryName && a.name === assignmentName)
            ),
            hiddenAssignments: s.hiddenAssignments.filter((k) => k !== key),
            hypotheticalScores: hs,
          };
        }),
      setManualGrade: (grade) =>
        patch((s) => {
          const rest = s.manualGrades.filter((g) => g.categoryName !== grade.categoryName);
          return { manualGrades: [...rest, grade] };
        }),
      reset: () => {
        setState(emptyCalcState());
        setStep(0);
        setParsed(null);
        setUncategorized([]);
        if (persist) sessionStorage.removeItem(KEYS.calc);
      },
      replace: (s) => setState(s),
    }),
    [patch, persist]
  );

  const value = useMemo(
    () => ({ state, ...actions, step, setStep, parsed, setParsed, uncategorized, setUncategorized }),
    [state, actions, step, parsed, uncategorized]
  );

  return <CalcContext.Provider value={value}>{children}</CalcContext.Provider>;
}

export const useCalc = () => useContext(CalcContext);
