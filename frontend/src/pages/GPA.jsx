import { useRef } from "react";
import { useNavigate } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import AnimatedNumber from "../components/ui/AnimatedNumber";
import Button from "../components/ui/Button";
import PenRing from "../components/ui/PenRing";
import Dialog from "../components/ui/Dialog";
import { useAuth, wasSignedIn } from "../state/auth";
import { rowHint, useGPA } from "../state/gpa";
import { useToast } from "../state/toast";
import { LETTERS, LETTER_GRADES, gpaToLetter } from "../lib/grades";
import { shortDate } from "../lib/format";
import "./gpa.css";

const ease = [0.23, 1, 0.32, 1];

function CourseRow({ c, index }) {
  const { update, remove } = useGPA();
  const reduce = useReducedMotion();
  const id = c.id;
  return (
    <motion.li
      className="course"
      data-hidden={c.isHidden || undefined}
      layout={reduce ? false : "position"}
      initial={{ opacity: 0, y: reduce ? 0 : -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ duration: 0.22, ease }}
    >
      <input
        className="input input-sm"
        aria-label={`Course ${index + 1} name`}
        placeholder="Course name"
        value={c.title}
        maxLength={120}
        data-course-title
        onChange={(e) => update(id, { title: e.target.value })}
      />
      <input
        className="input input-sm tnum course-credits"
        aria-label={`Credits for ${c.title || `course ${index + 1}`}`}
        inputMode="decimal"
        value={c.credits}
        onChange={(e) => /^\d{0,2}(\.\d{0,2})?$/.test(e.target.value) && update(id, { credits: e.target.value })}
      />
      <select
        className="select input-sm course-grade"
        aria-label={`Grade for ${c.title || `course ${index + 1}`}`}
        value={c.grade}
        onChange={(e) => update(id, { grade: e.target.value })}
      >
        {LETTERS.map((l) => (
          <option key={l} value={l}>
            {l} · {LETTER_GRADES[l].points.toFixed(1)}
          </option>
        ))}
      </select>
      <label className="course-major" title="Counts toward your major GPA">
        <input type="checkbox" checked={!!c.isForMajor} onChange={(e) => update(id, { isForMajor: e.target.checked })} />
        <span className="course-major-text">Major</span>
      </label>
      <span className="course-actions">
        <button
          type="button"
          className="icon-btn"
          aria-pressed={!!c.isHidden}
          aria-label={c.isHidden ? `Count ${c.title || "this course"} again` : `Leave ${c.title || "this course"} out`}
          title={c.isHidden ? "Count it again" : "Leave it out of the GPA"}
          onClick={() => update(id, { isHidden: !c.isHidden })}
        >
          {c.isHidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </button>
        <button type="button" className="icon-btn danger" aria-label={`Remove ${c.title || "course"}`} onClick={() => remove(id)}>
          <Trash2 aria-hidden />
        </button>
      </span>
    </motion.li>
  );
}

function Stat({ label, value, sub, hidden }) {
  return (
    <div className="gpa-stat">
      <span className="gpa-stat-label">{label}</span>
      <span className="gpa-stat-value">
        <AnimatedNumber value={value} decimals={2} fallback="–.––" className={value == null ? "gpa-stat-empty" : undefined} />
        {value != null && <PenRing className="gpa-stat-letter">{gpaToLetter(value)}</PenRing>}
      </span>
      <span className="faint gpa-stat-sub">{hidden ? "" : sub}</span>
    </div>
  );
}

export default function GPA() {
  const g = useGPA();
  const { user, verify, loading: authLoading } = useAuth();
  // Until we know whose GPA this is, hold the rows it will most likely have (same count as last time).
  const pending = !g.ready && (!authLoading || wasSignedIn());
  const toast = useToast();
  const nav = useNavigate();
  const listRef = useRef(null);

  const add = () => {
    g.add();
    requestAnimationFrame(() => {
      const all = listRef.current?.querySelectorAll("[data-course-title]");
      all?.[all.length - 1]?.focus();
    });
  };

  const save = async () => {
    if (!user) {
      g.stashForLogin();
      nav("/login", { state: { from: "/gpa" } });
      return;
    }
    try {
      if (!(await verify())) return;
      await g.save();
      toast("GPA saved", { tone: "good" });
    } catch (e) {
      toast(e.message, { tone: "bad" });
    }
  };

  const counted = g.courses.filter((c) => !c.isHidden);

  return (
    <div className="page container gpa">
      <header className="page-head">
        <div>
          <h1 className="page-title">GPA calculator</h1>
          <p className="page-sub">List your courses with their credits and final letter grades. Tick the ones in your major to get that GPA too.</p>
        </div>
      </header>

      <div className="gpa-layout">
        <section className="gpa-courses" aria-label="Courses">
          {(g.courses.length > 0 || pending) && (
            <div className="course course-head" aria-hidden>
              <span>Course</span>
              <span>Credits</span>
              <span>Grade</span>
              <span>Major</span>
              <span />
            </div>
          )}
          <ul ref={listRef} className="course-list">
            <AnimatePresence initial={false}>
              {g.courses.map((c, i) => (
                <CourseRow key={c.id} c={c} index={i} />
              ))}
            </AnimatePresence>
          </ul>
          {pending && (
            <ul className="course-list" aria-busy="true" aria-label="Loading your saved GPA">
              {Array.from({ length: rowHint() }, (_, i) => (
                <li key={i} className="course course-skel" aria-hidden>
                  <span className="skeleton" />
                  <span className="skeleton" />
                  <span className="skeleton" />
                  <span className="skeleton" />
                  <span />
                </li>
              ))}
            </ul>
          )}
          {g.courses.length === 0 && !pending && (
            <div className="gpa-empty">
              <p className="muted">No courses yet. Add your first one, or start with a few blank rows.</p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  for (let i = 0; i < 4; i++) g.add();
                }}
              >
                Add 4 rows
              </Button>
            </div>
          )}
          <div className="gpa-courses-foot">
            <Button variant="ghost" icon={Plus} onClick={add}>
              Add course
            </Button>
            {g.courses.length > 0 && (
              <button type="button" className="text-btn" onClick={g.clear}>
                Clear all
              </button>
            )}
          </div>
        </section>

        <aside className="gpa-summary" aria-label="Your GPA">
          <Stat label="Overall GPA" value={g.overall?.gpa ?? null} sub={g.overall ? `${+g.overall.credits.toFixed(2)} credits counted` : "Add a course"} />
          <hr className="divider" />
          <Stat
            label="Major GPA"
            value={g.major?.gpa ?? null}
            sub={g.major ? `${+g.major.credits.toFixed(2)} credits in your major` : "Tick Major on a course"}
          />
          <div className="gpa-save">
            <Button variant={user && g.saved && !g.dirty ? "secondary" : "primary"} onClick={save} loading={g.saving} disabled={user ? !g.dirty || !counted.length : !g.courses.length} icon={user && !g.dirty && g.saved ? Check : undefined}>
              {!user ? "Log in to save" : g.dirty || !g.saved ? "Save GPA" : "Saved"}
            </Button>
            {user && g.saved && g.dirty && (
              <button type="button" className="text-btn" onClick={g.discard}>
                Discard changes
              </button>
            )}
            <p className="hint">
              {user
                ? g.saved
                  ? `Last saved ${shortDate(g.saved.created_at)}. Shows up on your dashboard.`
                  : "Save it to see it on your dashboard."
                : "Your courses stay in this browser until you log in and save."}
            </p>
          </div>
        </aside>
      </div>

      <Dialog
        open={!!g.conflict}
        onClose={() => g.resolveConflict("saved")}
        title="You already have a saved GPA"
        description="You added courses before logging in, and your account has a GPA saved from before. Which one do you want to keep?"
        actions={
          <>
            <Button variant="secondary" onClick={() => g.resolveConflict("saved")}>
              Keep the saved one
            </Button>
            <Button variant="primary" onClick={() => g.resolveConflict("draft")}>
              Use what I just entered
            </Button>
          </>
        }
      />
    </div>
  );
}
