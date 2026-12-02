import { gpaToLetter, gradeTone, percentageToLetter } from "./grades";

/** How a saved calculation's overall grade reads: a percentage, or grade points for letter-only manual calcs. */
export function savedGrade(calc) {
  const r = calc?.results || {};
  const v = Number(r.overall_grade);
  const points = r.calculation_mode === "manual" && (r.has_letter_grades || r.manual_grades?.[0]?.isLetter);
  if (!Number.isFinite(v)) return { value: null, text: "–", letter: null, tone: "none", points: false };
  if (points) return { value: v, text: v.toFixed(2), letter: gpaToLetter(v), tone: gradeTone(v * 25), points: true };
  return { value: v, text: `${v.toFixed(1)}%`, letter: percentageToLetter(v), tone: gradeTone(v), points: false };
}

/** Backend sends naive local-time ISO strings already in the user's timezone. */
export function parseDate(s) {
  if (!s) return null;
  const d = new Date(String(s).replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function shortDate(s) {
  const d = parseDate(s);
  if (!d) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

export function relativeDate(s) {
  const d = parseDate(s);
  if (!d) return "";
  const days = Math.round((Date.now() - d.getTime()) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return shortDate(s);
}

/** Real (non-what-if) assignments. List rows carry the count, a full calculation has the assignments. */
export const assignmentCount = (calc) =>
  Number.isFinite(calc?.assignment_count)
    ? calc.assignment_count
    : (calc?.categories || []).reduce((n, c) => n + (c.assignments || []).filter((a) => !a.isHypothetical).length, 0);

/** Category count, from a list row or a full calculation. */
export const categoryCount = (calc) =>
  Number.isFinite(calc?.category_count) ? calc.category_count : (calc?.categories || []).length;
