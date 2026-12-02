/**
 * Dev-only fake backend (`npm run dev:mock`), so the UI can be built and clicked
 * through without the API. Never bundled into production: main.jsx only imports it
 * behind import.meta.env.DEV. State lives in sessionStorage so a reload keeps it.
 */
const KEY = "gf-mock-db";

import { SAMPLE as SAMPLE_PASTE } from "./sample";

const seed = () => ({
  user: null,
  nextId: 40,
  accounts: [{ id: 1, name: "Tyler Collo", email: "test@gradeflow.org", password: "password123", timezone: "America/New_York" }],
  calcs: [
    {
      id: 31,
      name: "CSCI 2113 · Software Engineering",
      created_at: "2026-11-20T15:20:00",
      raw_data: SAMPLE_PASTE,
      results: { overall_grade: 87.4, total_points_earned: 151.5, total_points_possible: 180, calculation_mode: "blackboard", manual_grades: [] },
      categories: [
        { name: "Homework", weight: 25, assignments: [
          { name: "Homework 1: Variables", status: "GRADED", score: 9, total_points: 10 },
          { name: "Homework 2: Loops", status: "GRADED", score: 10, total_points: 10 },
          { name: "Homework 3: Functions", status: "GRADED", score: 8.5, total_points: 10 },
          { name: "Homework 4: Recursion", status: "UPCOMING", score: 0, total_points: 10 },
        ] },
        { name: "Quizzes", weight: 15, assignments: [
          { name: "Quiz 1", status: "GRADED", score: 18, total_points: 20 },
          { name: "Quiz 2", status: "GRADED", score: 15, total_points: 20 },
        ] },
        { name: "Exams", weight: 50, assignments: [
          { name: "Midterm Exam", status: "GRADED", score: 82, total_points: 100 },
          { name: "Final Exam", status: "UPCOMING", score: 0, total_points: 150, hasHypotheticalScore: true, originalScore: 0, savedHypotheticalScore: 120 },
        ] },
        { name: "Labs", weight: 10, assignments: [
          { name: "Lab 1: Setup", status: "GRADED", score: 5, total_points: 5 },
          { name: "Lab 2: Debugging", status: "GRADED", score: 4, total_points: 5 },
        ] },
      ],
    },
    {
      id: 27,
      name: "PHIL 2135 · Ethics",
      created_at: "2026-10-02T11:05:00",
      raw_data: "",
      results: { overall_grade: 3.7, total_points_earned: 0, total_points_possible: 0, calculation_mode: "manual", has_letter_grades: true, manual_grades: [
        { categoryName: "Essays", grade: "A-", isLetter: true, value: 3.7 },
        { categoryName: "Participation", grade: "A", isLetter: true, value: 4 },
        { categoryName: "Final paper", grade: "B+", isLetter: true, value: 3.3 },
      ] },
      categories: [
        { name: "Essays", weight: 50, assignments: [] },
        { name: "Participation", weight: 20, assignments: [] },
        { name: "Final paper", weight: 30, assignments: [] },
      ],
    },
    {
      id: 22,
      name: "MATH 2184 · Linear Algebra",
      created_at: "2026-09-18T19:42:00",
      raw_data: "",
      results: { overall_grade: 91.2, total_points_earned: 228, total_points_possible: 250, calculation_mode: "blackboard", manual_grades: [] },
      categories: [
        { name: "Problem sets", weight: 40, assignments: [
          { name: "PS 1", status: "GRADED", score: 48, total_points: 50 },
          { name: "PS 2", status: "GRADED", score: 45, total_points: 50 },
        ] },
        { name: "Exams", weight: 60, assignments: [
          { name: "Exam 1", status: "GRADED", score: 135, total_points: 150 },
        ] },
      ],
    },
  ],
  gpas: [
    {
      id: 12,
      name: "My GPA",
      created_at: "2026-11-02T10:00:00",
      overallGPA: "3.62",
      majorGPA: "3.78",
      courses: [
        { id: "c1", title: "Data Structures", credits: "3", grade: "A", isForMajor: true, isHidden: false },
        { id: "c2", title: "Discrete Math", credits: "3", grade: "A-", isForMajor: true, isHidden: false },
        { id: "c3", title: "University Writing", credits: "4", grade: "B+", isForMajor: false, isHidden: false },
        { id: "c4", title: "Systems Programming", credits: "3", grade: "B+", isForMajor: true, isHidden: false },
        { id: "c5", title: "Intro to Psychology", credits: "3", grade: "A", isForMajor: false, isHidden: false },
      ],
    },
  ],
});

const load = () => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY)) || seed();
  } catch {
    return seed();
  }
};
const store = (db) => sessionStorage.setItem(KEY, JSON.stringify(db));

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const fail = (status, detail) => json({ detail }, status);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Same block pattern the backend's parser uses. */
function parse(raw, categories) {
  const text = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
  const re =
    /([^\n]+)\n(?:Due:[^\n]+\n)?(?:(Assignment|Discussion|Test|Blog|Quiz|Exam)\n)?(?:[A-Za-z]+ \d{1,2}, \d{4}(?:[^\n]*(?:AM|PM))?\n)?(Graded|Upcoming)\n(\s*-|\s*[0-9.]+)\n\/([0-9.]+)/g;
  const out = [];
  const guess = (name) => {
    const n = name.toLowerCase();
    const pick = (words) => categories.find((c) => words.some((w) => c.toLowerCase().includes(w)));
    if (/(homework|hw|problem set|ps\b)/.test(n)) return pick(["homework", "problem", "assign"]);
    if (/quiz/.test(n)) return pick(["quiz"]);
    if (/(exam|midterm|final|test)/.test(n)) return pick(["exam", "test", "midterm"]);
    if (/lab/.test(n)) return pick(["lab"]);
    return null;
  };
  for (const m of text.matchAll(re)) {
    const name = m[1].trim();
    if (["Test", "Assignment", "Graded", "Upcoming"].includes(name)) continue;
    const suggested = guess(name);
    out.push({
      name,
      status: m[3] === "Graded" ? "GRADED" : "UPCOMING",
      score: m[4].trim() === "-" ? 0 : parseFloat(m[4]),
      total_points: parseFloat(m[5]),
      suggested_category: suggested || null,
      category_confidence: suggested ? 0.9 : null,
    });
  }
  return out;
}

async function handle(url, init) {
  const db = load();
  const method = (init?.method || "GET").toUpperCase();
  const path = url.pathname;
  const body = () => (typeof init?.body === "string" ? JSON.parse(init.body) : {});
  await wait(path.includes("calculate") ? 700 : 180);

  if (init?.headers?.["X-Requested-With"] !== "XMLHttpRequest") return fail(403, "Missing CSRF header");

  const authed = db.user != null;
  const need = () => (authed ? null : fail(401, "Not authenticated"));

  if (path === "/api/auth/me") return authed ? json(db.user) : fail(401, "Not authenticated");
  if (path === "/api/auth/login" && method === "POST") {
    const { email, password } = body();
    const acct = db.accounts.find((a) => a.email === email?.toLowerCase() && a.password === password);
    if (!acct) return fail(401, "Incorrect email or password");
    db.user = { id: acct.id, name: acct.name, email: acct.email, timezone: acct.timezone, profile_picture: null };
    store(db);
    return json(db.user);
  }
  if (path === "/api/auth/register" && method === "POST") {
    const { name, email, password } = body();
    if (db.accounts.some((a) => a.email === email.toLowerCase())) return fail(400, "Email already registered");
    const acct = { id: db.nextId++, name, email: email.toLowerCase(), password, timezone: "America/New_York" };
    db.accounts.push(acct);
    db.user = { id: acct.id, name, email: acct.email, timezone: acct.timezone, profile_picture: null };
    db.calcs = [];
    db.gpas = [];
    store(db);
    return json(db.user);
  }
  if (path === "/api/auth/logout") {
    db.user = null;
    store(db);
    return json({ message: "Logged out" });
  }
  if (path === "/api/users/timezone") return json({ timezone: body().timezone });
  if (path === "/api/users/me" && method === "DELETE") {
    const r = need();
    if (r) return r;
    sessionStorage.removeItem(KEY);
    return json({ message: "Account deleted successfully" });
  }

  if (path === "/api/grades/calculate/raw") {
    const cats = JSON.parse(init.headers["X-Grade-Categories"] || "[]");
    const assignments = parse(String(init.body || ""), cats);
    if (!assignments.length) return fail(400, "No valid assignments could be parsed from the input data");
    return json({ assignments, overall_grade: 0, total_points_earned: 0, total_points_possible: 0 });
  }

  const r = need();
  if (r) return r;

  // list rows are light, like the real API: no raw_data or assignments
  const light = (c) => ({
    id: c.id,
    name: c.name,
    created_at: c.created_at,
    results: { ...c.results, manual_grades: undefined, has_letter_grades: !!c.results?.manual_grades?.[0]?.isLetter },
    assignment_count: (c.categories || []).reduce((n, k) => n + (k.assignments || []).filter((a) => !a.isHypothetical).length, 0),
    category_count: (c.categories || []).length,
  });
  if (path === "/api/grades/saved") return json(db.calcs.map(light));
  if (path === "/api/grades/save" && method === "POST") {
    const b = body();
    const calc = {
      id: db.nextId++,
      name: b.name,
      created_at: new Date().toISOString().slice(0, 19),
      raw_data: b.raw_data,
      results: {
        overall_grade: b.overall_grade,
        total_points_earned: b.total_points_earned,
        total_points_possible: b.total_points_possible,
        calculation_mode: b.calculation_mode,
        manual_grades: b.manualGrades,
      },
      categories: b.categories,
    };
    db.calcs.unshift(calc);
    store(db);
    return json({ id: calc.id, message: "Calculation saved successfully" });
  }
  if (path === "/api/grades/dashboard/stats") {
    const grades = db.calcs.map((c) => c.results.overall_grade);
    return json({
      latest_grade: grades[0] ?? null,
      average_grade: grades.length ? grades.reduce((a, b) => a + b, 0) / grades.length : null,
      total_assignments: db.calcs.reduce((s, c) => s + c.categories.reduce((t, k) => t + k.assignments.length, 0), 0),
      grade_history: db.calcs.map((c) => ({ date: c.created_at, grade: c.results.overall_grade })),
      category_averages: {},
    });
  }
  if (path === "/api/grades/dashboard/recent") return json(db.calcs.slice(0, Number(url.searchParams.get("limit") || 3)).map(light));
  if (path === "/api/grades/dashboard/trends")
    return json({
      overall_trend: [...db.calcs].reverse().map((c) => ({ date: c.created_at, grade: c.results.overall_grade })),
      category_trends: {},
    });

  if (path === "/api/grades/gpa/saved") return json(db.gpas);
  if (path === "/api/grades/gpa/save" && method === "POST") {
    const g = { ...body(), id: db.nextId++, created_at: new Date().toISOString().slice(0, 19) };
    db.gpas.unshift(g);
    store(db);
    return json({ id: g.id, message: "GPA saved" });
  }
  let m = path.match(/^\/api\/grades\/gpa\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    const i = db.gpas.findIndex((g) => g.id === id);
    if (i < 0) return fail(404, "GPA calculation not found");
    if (method === "GET") return json(db.gpas[i]);
    if (method === "PUT") {
      db.gpas[i] = { ...db.gpas[i], ...body(), created_at: new Date().toISOString().slice(0, 19) };
      store(db);
      return json({ id, message: "GPA updated" });
    }
    if (method === "DELETE") {
      db.gpas.splice(i, 1);
      store(db);
      return json({ message: "deleted" });
    }
  }
  m = path.match(/^\/api\/grades\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    const i = db.calcs.findIndex((c) => c.id === id);
    if (i < 0) return fail(404, "Calculation not found");
    if (method === "GET") return json(db.calcs[i]);
    if (method === "DELETE") {
      db.calcs.splice(i, 1);
      store(db);
      return json({ message: "Calculation deleted successfully" });
    }
    if (method === "PUT") {
      const b = body();
      db.calcs[i] = { ...db.calcs[i], name: b.name, raw_data: b.raw_data, categories: b.categories, results: b.results };
      store(db);
      return json({ id, message: "Calculation updated successfully" });
    }
  }
  return fail(404, `Mock has no route for ${method} ${path}`);
}

export function installMockApi() {
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, window.location.origin);
    if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) return handle(url, init);
    return real(input, init);
  };
  console.info("[gradeflow] mock API on. Test login: test@gradeflow.org / password123");
}
