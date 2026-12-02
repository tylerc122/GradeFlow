/** Every key the app writes, so logout and account deletion can wipe them all. */
export const KEYS = {
  calc: "gf-calculator", // sessionStorage: in-progress calculation
  gpaDraft: "gpaCalculatorData", // localStorage: guest GPA draft
  gpaPending: "pendingGPASave", // localStorage: GPA stashed before login
  gpaHidden: "gf-gpa-hidden",
  lastViewed: "lastViewedCalculation",
  layout: "gf-layout", // layout hints (counts only), see lib/hints.js
};

const LEGACY = [
  "calculatorState",
  "categories",
  "grades",
  "gradeCategories",
  "isResultsView",
  "calculatorData",
  "hasSeenResults",
  "originalCalculatorState",
  "keepNavExpanded",
  "hasSeenTutorial",
];

export function clearUserData() {
  for (const k of [...Object.values(KEYS), ...LEGACY]) {
    localStorage.removeItem(k);
    sessionStorage.removeItem(k);
  }
}

export function readJSON(store, key, fallback) {
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
