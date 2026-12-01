/**
 * Grade math, in one place and free of React so it's easy to test.
 *
 * A few rules that differ from the old app on purpose:
 * - An UPCOMING assignment with no what-if score isn't counted (it used to count as 0,
 *   which dragged the "current" grade down for work that isn't due yet).
 * - Categories with nothing graded yet are left out and the remaining weights are
 *   renormalized, the way most LMS "current grade" numbers work. When every category
 *   has graded work this is identical to the plain weighted sum.
 * - What-if scores and hypothetical assignments only apply while what-if is on, so
 *   toggling it shows your real grade vs. your scenario.
 */

export const LETTER_GRADES = {
  "A+": { points: 4.0, minPercent: 97 },
  A: { points: 4.0, minPercent: 93 },
  "A-": { points: 3.7, minPercent: 90 },
  "B+": { points: 3.3, minPercent: 87 },
  B: { points: 3.0, minPercent: 83 },
  "B-": { points: 2.7, minPercent: 80 },
  "C+": { points: 2.3, minPercent: 77 },
  C: { points: 2.0, minPercent: 73 },
  "C-": { points: 1.7, minPercent: 70 },
  "D+": { points: 1.3, minPercent: 67 },
  D: { points: 1.0, minPercent: 63 },
  "D-": { points: 0.7, minPercent: 60 },
  F: { points: 0.0, minPercent: 0 },
};

export const LETTERS = Object.keys(LETTER_GRADES);

export const isLetterGrade = (v) => typeof v === "string" && v.trim().toUpperCase() in LETTER_GRADES;

export const letterGradeToPoints = (v) => (isLetterGrade(v) ? LETTER_GRADES[v.trim().toUpperCase()].points : null);

export function percentageToLetter(pct) {
  if (pct == null || !Number.isFinite(pct)) return null;
  for (const [letter, { minPercent }] of Object.entries(LETTER_GRADES)) {
    if (pct >= minPercent) return letter;
  }
  return "F";
}

export function gpaToLetter(gpa) {
  if (gpa >= 4.0) return "A";
  if (gpa >= 3.7) return "A-";
  if (gpa >= 3.3) return "B+";
  if (gpa >= 3.0) return "B";
  if (gpa >= 2.7) return "B-";
  if (gpa >= 2.3) return "C+";
  if (gpa >= 2.0) return "C";
  if (gpa >= 1.7) return "C-";
  if (gpa >= 1.3) return "D+";
  if (gpa >= 1.0) return "D";
  if (gpa >= 0.7) return "D-";
  return "F";
}

/** "good" | "ok" | "warn" | "bad" tone for a percentage, used for small color cues only. */
export function gradeTone(pct) {
  if (pct == null || !Number.isFinite(pct)) return "none";
  if (pct >= 90) return "good";
  if (pct >= 80) return "ok";
  if (pct >= 70) return "warn";
  return "bad";
}

export const scoreKey = (categoryName, assignmentName) => `${categoryName}-${assignmentName}`;

const num = (v) => {
  const n = typeof v === "string" ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : 0;
};

/** Numeric value out of a what-if entry ({ score, numericScore }). */
export function hypotheticalValue(entry) {
  if (!entry) return null;
  if (entry.numericScore != null && Number.isFinite(entry.numericScore)) return entry.numericScore;
  if (entry.score === "" || entry.score == null) return null;
  return num(entry.score);
}

/** All assignments shown in a category: real ones, plus what-if additions while what-if is on. */
export function categoryAssignments(category, ctx) {
  const real = category.assignments || [];
  if (!ctx.whatIf) return real;
  const extra = (ctx.hypotheticalAssignments || []).filter((a) => a.categoryName === category.name);
  return [...real, ...extra];
}

/**
 * Score that counts for an assignment, or null when it shouldn't count yet.
 * ctx: { whatIf, hypotheticalScores, hiddenAssignments }
 */
export function countedScore(assignment, categoryName, ctx) {
  const key = scoreKey(categoryName, assignment.name);
  if (ctx.hiddenAssignments?.includes(key)) return null;
  if (ctx.whatIf) {
    const hv = hypotheticalValue(ctx.hypotheticalScores?.[key]);
    if (hv != null) return hv;
  }
  if (assignment.status === "UPCOMING") return null;
  return num(assignment.score);
}

export function categoryStats(category, ctx) {
  let earned = 0;
  let possible = 0;
  let counted = 0;
  let upcoming = 0;
  const items = categoryAssignments(category, ctx);
  for (const a of items) {
    const s = countedScore(a, category.name, ctx);
    if (s == null) {
      if (a.status === "UPCOMING" && !ctx.hiddenAssignments?.includes(scoreKey(category.name, a.name))) upcoming++;
      continue;
    }
    earned += s;
    possible += num(a.total_points);
    counted++;
  }
  return {
    grade: possible > 0 ? (earned / possible) * 100 : null,
    earned,
    possible,
    counted,
    upcoming,
    total: items.length,
  };
}

/** Weighted overall percentage (renormalized over categories with graded work), or null. */
export function overallGrade(categories, ctx) {
  let weighted = 0;
  let weightSum = 0;
  for (const c of categories || []) {
    const { grade } = categoryStats(c, ctx);
    if (grade == null) continue;
    const w = num(c.weight);
    weighted += grade * w;
    weightSum += w;
  }
  return weightSum > 0 ? weighted / weightSum : null;
}

/** How much a category moves the final grade, in percentage points. */
export function categoryContribution(category, categories, ctx) {
  const stats = categoryStats(category, ctx);
  if (stats.grade == null) return null;
  const weightSum = (categories || []).reduce((s, c) => (categoryStats(c, ctx).grade == null ? s : s + num(c.weight)), 0);
  return weightSum > 0 ? (stats.grade * num(category.weight)) / weightSum : null;
}

/**
 * What average do you need on everything that's still upcoming to land at `target`%?
 * Treats each remaining item as scoring p% of its points and solves the (linear) overall grade for p.
 */
export function neededOnRemaining(categories, ctx, target) {
  const remainingByCat = new Map();
  let remainingCount = 0;
  for (const c of categories || []) {
    let pts = 0;
    for (const a of categoryAssignments(c, ctx)) {
      const key = scoreKey(c.name, a.name);
      if (ctx.hiddenAssignments?.includes(key)) continue;
      if (countedScore(a, c.name, ctx) != null) continue;
      pts += num(a.total_points);
      remainingCount++;
    }
    remainingByCat.set(c.name, pts);
  }
  if (remainingCount === 0) return { remainingCount: 0, needed: null };

  const finalAt = (p) => {
    let weighted = 0;
    let weightSum = 0;
    for (const c of categories) {
      const s = categoryStats(c, ctx);
      const rem = remainingByCat.get(c.name) || 0;
      const possible = s.possible + rem;
      if (possible <= 0) continue;
      const w = num(c.weight);
      weighted += ((s.earned + p * rem) / possible) * 100 * w;
      weightSum += w;
    }
    return weightSum > 0 ? weighted / weightSum : 0;
  };

  const a = finalAt(0);
  const b = finalAt(1) - a;
  if (b <= 0) return { remainingCount, needed: null };
  return { remainingCount, needed: ((target - a) / b) * 100, floor: a, ceiling: a + b };
}

/** Manual mode: one grade per category, either letters (GPA points) or percentages. */
export function manualOverall(categories, manualGrades) {
  let weighted = 0;
  let weightSum = 0;
  let letters = false;
  for (const c of categories || []) {
    const g = manualGrades?.find((m) => m.categoryName === c.name);
    if (!g || g.grade === "" || g.grade == null) continue;
    let v;
    if (g.isLetter) {
      if (!isLetterGrade(g.grade)) continue;
      letters = true;
      v = letterGradeToPoints(g.grade);
    } else {
      v = num(g.value ?? g.grade);
    }
    weighted += v * num(c.weight);
    weightSum += num(c.weight);
  }
  return { value: weightSum > 0 ? weighted / weightSum : null, isGPA: letters };
}

/** Totals of graded points, for the saved calculation summary. */
export function pointTotals(categories, ctx) {
  let earned = 0;
  let possible = 0;
  for (const c of categories || []) {
    const s = categoryStats(c, ctx);
    earned += s.earned;
    possible += s.possible;
  }
  return { earned, possible };
}

/** Weights of a category setup: total and whether it's valid to continue. */
export function validateCategories(categories) {
  const total = (categories || []).reduce((s, c) => s + (parseFloat(c.weight) || 0), 0);
  const names = (categories || []).map((c) => (c.name || "").trim().toLowerCase());
  const duplicate = names.find((n, i) => n && names.indexOf(n) !== i) || null;
  const missingName = names.some((n) => !n);
  const badWeight = (categories || []).some((c) => {
    const w = parseFloat(c.weight);
    return !Number.isFinite(w) || w <= 0 || w > 100;
  });
  const balanced = Math.abs(total - 100) < 0.01;
  return {
    total,
    duplicate,
    missingName,
    badWeight,
    balanced,
    ok: categories?.length > 0 && !duplicate && !missingName && !badWeight && balanced,
  };
}
