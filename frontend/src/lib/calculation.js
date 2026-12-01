/**
 * Turns calculator state into what the backend stores, and back.
 *
 * Saved assignments keep their real score in `score`; a what-if score rides along as
 * `savedHypotheticalScore` (with `hasHypotheticalScore`). Older saves stored the what-if
 * value in `score` and the real one in `originalScore`, and hydrate() reads both shapes.
 * What-if-only assignments are saved with `isHypothetical: true` so they come back as
 * hypotheticals instead of turning into real grades.
 */
import { hypotheticalValue, manualOverall, overallGrade, pointTotals, scoreKey } from "./grades";

export const emptyCalcState = () => ({
  categories: [],
  mode: "blackboard",
  rawGradeData: "",
  manualGrades: [],
  hypotheticalScores: {},
  hypotheticalAssignments: [],
  hiddenAssignments: [],
  whatIfMode: false,
  targetGrade: "",
});

const ctxOf = (s, whatIf) => ({
  whatIf,
  hypotheticalScores: s.hypotheticalScores,
  hypotheticalAssignments: s.hypotheticalAssignments,
  hiddenAssignments: s.hiddenAssignments,
});

export function hasScenario(s) {
  return (
    s.hypotheticalAssignments.length > 0 ||
    Object.values(s.hypotheticalScores || {}).some((e) => hypotheticalValue(e) != null)
  );
}

function serializeCategories(s) {
  return s.categories.map((c) => {
    const assignments = (c.assignments || []).map((a) => {
      const key = scoreKey(c.name, a.name);
      const out = { ...a, hidden: s.hiddenAssignments.includes(key) };
      delete out.categoryName;
      delete out._id;
      const hv = hypotheticalValue(s.hypotheticalScores[key]);
      if (hv != null) {
        out.hasHypotheticalScore = true;
        out.originalScore = a.score;
        out.savedHypotheticalScore = hv;
      } else {
        delete out.hasHypotheticalScore;
        delete out.originalScore;
        delete out.savedHypotheticalScore;
      }
      return out;
    });
    const hypotheticals = s.hypotheticalAssignments
      .filter((a) => a.categoryName === c.name)
      .map((a) => ({
        name: a.name,
        score: Number(a.score) || 0,
        total_points: Number(a.total_points) || 1,
        status: "HYPOTHETICAL",
        isHypothetical: true,
        hidden: s.hiddenAssignments.includes(scoreKey(c.name, a.name)),
      }));
    return { name: c.name.trim(), weight: Number(c.weight), assignments: [...assignments, ...hypotheticals] };
  });
}

function results(s) {
  if (s.mode === "manual") {
    const { value, isGPA } = manualOverall(s.categories, s.manualGrades);
    return {
      overall_grade: value ?? 0,
      has_letter_grades: isGPA,
      total_points_earned: 0,
      total_points_possible: 0,
    };
  }
  const real = ctxOf(s, false);
  const { earned, possible } = pointTotals(s.categories, real);
  const out = {
    overall_grade: overallGrade(s.categories, real) ?? 0,
    total_points_earned: earned,
    total_points_possible: possible,
  };
  if (hasScenario(s)) out.what_if_grade = overallGrade(s.categories, ctxOf(s, true));
  return out;
}

/** Body for POST /api/grades/save */
export function buildSavePayload(name, s) {
  const r = results(s);
  return {
    name: name.trim(),
    raw_data: s.mode === "blackboard" ? s.rawGradeData : "",
    calculation_mode: s.mode,
    manualGrades: s.mode === "manual" ? s.manualGrades : [],
    categories: serializeCategories(s),
    overall_grade: r.overall_grade,
    total_points_earned: r.total_points_earned,
    total_points_possible: r.total_points_possible,
  };
}

/** Body for PUT /api/grades/:id */
export function buildUpdatePayload(calc, s) {
  const r = results(s);
  return {
    name: calc.name,
    raw_data: calc.raw_data ?? s.rawGradeData,
    categories: serializeCategories(s),
    results: {
      ...(calc.results || {}),
      ...r,
      calculation_mode: s.mode,
      manual_grades: s.mode === "manual" ? s.manualGrades : [],
    },
  };
}

const finite = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

/** Saved calculation from the API -> calculator state. */
export function hydrate(data) {
  const s = emptyCalcState();
  s.mode = data?.results?.calculation_mode || "blackboard";
  s.rawGradeData = data?.raw_data || "";
  s.manualGrades = Array.isArray(data?.results?.manual_grades) ? data.results.manual_grades : [];

  s.categories = (data?.categories || []).map((c) => {
    const assignments = [];
    for (const raw of c.assignments || []) {
      const a = {
        ...raw,
        name: String(raw.name ?? ""),
        status: raw.status || "GRADED",
        score: finite(raw.score),
        total_points: finite(raw.total_points, 1) || 1,
      };
      const key = scoreKey(c.name, a.name);
      if (a.hidden) s.hiddenAssignments.push(key);
      if (a.isHypothetical) {
        s.hypotheticalAssignments.push({
          name: a.name,
          score: a.score,
          total_points: a.total_points,
          status: "HYPOTHETICAL",
          categoryName: c.name,
          isHypothetical: true,
        });
        continue;
      }
      if (a.hasHypotheticalScore && a.originalScore !== undefined) {
        const hv = finite(a.savedHypotheticalScore ?? a.score);
        s.hypotheticalScores[key] = { score: String(hv), numericScore: hv };
        a.score = finite(a.originalScore);
      }
      delete a.hidden;
      assignments.push(a);
    }
    return { name: c.name, weight: finite(c.weight), assignments };
  });
  return s;
}
