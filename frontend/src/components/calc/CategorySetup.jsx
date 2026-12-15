import { useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Plus, X } from "lucide-react";
import Button from "../ui/Button";
import { uid } from "../../lib/ids";
import { validateCategories } from "../../lib/grades";

const PRESETS = [
  { label: "Homework · Quizzes · Exams", cats: [["Homework", 30], ["Quizzes", 20], ["Exams", 50]] },
  { label: "Assignments · Midterm · Final", cats: [["Assignments", 40], ["Midterm", 25], ["Final", 35]] },
  { label: "Labs · Projects · Exams", cats: [["Labs", 20], ["Projects", 40], ["Exams", 40]] },
];

const catId = () => uid("cat");

export default function CategorySetup({ categories, onChange, showErrors }) {
  const reduce = useReducedMotion();
  const listRef = useRef(null);
  const v = validateCategories(categories);
  const over = v.total > 100.005;
  const fill = Math.min(v.total, 100) / 100;

  const update = (id, patch) => onChange(categories.map((c) => (c._id === id ? { ...c, ...patch } : c)));
  const remove = (id) => onChange(categories.filter((c) => c._id !== id));
  const add = () => {
    onChange([...categories, { _id: catId(), name: "", weight: "", assignments: [] }]);
    requestAnimationFrame(() => {
      const inputs = listRef.current?.querySelectorAll("input[data-name]");
      inputs?.[inputs.length - 1]?.focus();
    });
  };

  const names = categories.map((c) => c.name.trim().toLowerCase());

  return (
    <div className="setup">
      <div className="step-head">
        <h2 className="step-title">What's in your syllabus?</h2>
        <p className="step-sub">Add each grade category and how much it counts. Weights need to add up to 100%.</p>
      </div>

      {categories.length === 0 && (
        <div className="presets">
          <span className="faint">Start with an example</span>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="preset"
              aria-label={p.cats.map(([name, weight]) => `${name} ${weight}%`).join(", ")}
              onClick={() => onChange(p.cats.map(([name, weight]) => ({ _id: catId(), name, weight: String(weight), assignments: [] })))}
            >
              <span>{p.label}</span>
              <span className="preset-split" aria-hidden="true">
                {p.cats.map(([name, weight]) => (
                  <span key={name} style={{ flex: weight }}>{weight}%</span>
                ))}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="setup-table" ref={listRef}>
        {categories.length > 0 && (
          <div className="setup-row setup-row-head" aria-hidden>
            <span>Category</span>
            <span>Weight</span>
            <span />
          </div>
        )}
        <AnimatePresence initial={false}>
          {categories.map((c, i) => {
            const dup = c.name.trim() && names.indexOf(c.name.trim().toLowerCase()) !== i;
            const w = parseFloat(c.weight);
            const badW = showErrors && (!Number.isFinite(w) || w <= 0 || w > 100);
            const badName = showErrors && (!c.name.trim() || dup);
            return (
              <motion.div
                key={c._id}
                className="setup-row"
                layout={!reduce}
                initial={{ opacity: 0, y: reduce ? 0 : -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
              >
                <div className="field">
                  <label className="visually-hidden" htmlFor={`${c._id}-n`}>
                    Category name
                  </label>
                  <input
                    id={`${c._id}-n`}
                    data-name
                    className="input"
                    placeholder="e.g. Homework"
                    value={c.name}
                    maxLength={100}
                    aria-invalid={badName || dup || undefined}
                    onChange={(e) => update(c._id, { name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.closest(".setup-row")?.querySelector("input[data-weight]")?.focus();
                      }
                    }}
                  />
                  {dup && <span className="error-text">Already have a category with this name</span>}
                </div>
                <div className="field">
                  <label className="visually-hidden" htmlFor={`${c._id}-w`}>
                    Weight for {c.name || "this category"}
                  </label>
                  <div className="affix">
                    <input
                      id={`${c._id}-w`}
                      data-weight
                      className="input tnum"
                      inputMode="decimal"
                      placeholder="0"
                      value={c.weight}
                      aria-invalid={badW || undefined}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (/^\d{0,3}(\.\d{0,2})?$/.test(val)) update(c._id, { weight: val });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (i === categories.length - 1) add();
                          else listRef.current?.querySelectorAll("input[data-name]")?.[i + 1]?.focus();
                        }
                      }}
                    />
                    <span className="affix-suffix">%</span>
                  </div>
                </div>
                <button type="button" className="icon-btn danger" aria-label={`Remove ${c.name || "category"}`} onClick={() => remove(c._id)}>
                  <X aria-hidden />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      <Button variant="ghost" icon={Plus} onClick={add} className="setup-add">
        Add category
      </Button>

      <div className="weight-meter" data-state={v.balanced ? "ok" : over ? "over" : "under"}>
        <div className="weight-meter-top">
          <span className="label">Total</span>
          <span className="tnum weight-meter-num">
            {Number.isInteger(v.total) ? v.total : v.total.toFixed(2)}%
          </span>
          <span />
        </div>
        <div className="weight-meter-track" aria-hidden>
          <motion.div
            className="weight-meter-fill"
            initial={false}
            animate={{ scaleX: fill }}
            transition={{ type: "spring", duration: 0.45, bounce: 0 }}
          />
        </div>
        <p className="hint weight-meter-msg" aria-live="polite">
          {v.balanced
            ? "Adds up. You're good to go."
            : over
              ? `${(v.total - 100).toFixed(2).replace(/\.00$/, "")}% over. Trim a weight somewhere.`
              : categories.length
                ? `${(100 - v.total).toFixed(2).replace(/\.00$/, "")}% left to assign.`
                : "Add your first category to start."}
        </p>
      </div>
    </div>
  );
}
