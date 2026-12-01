import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ClipboardPaste, PencilLine } from "lucide-react";
import Segmented from "../ui/Segmented";
import { isLetterGrade, letterGradeToPoints } from "../../lib/grades";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function PasteInput({ value, onChange, error }) {
  const id = useId();
  const lines = value ? value.split("\n").filter((l) => l.trim()).length : 0;
  return (
    <div className="paste">
      <ol className="paste-steps">
        <li>Open your course's <strong>Grades</strong> page on Blackboard.</li>
        <li>
          Select everything with <kbd className="kbd">{isMac ? "⌘" : "Ctrl"}</kbd> <kbd className="kbd">A</kbd> and copy
          it.
        </li>
        <li>Paste it below. Extra text around the grades is fine.</li>
      </ol>
      <div className="field">
        <label className="visually-hidden" htmlFor={id}>
          Pasted grades
        </label>
        <textarea
          id={id}
          className="textarea paste-area"
          placeholder="Paste your grades here…"
          value={value}
          spellCheck={false}
          aria-invalid={!!error || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(e) => onChange(e.target.value)}
          maxLength={200000}
        />
        <div className="paste-meta" id={`${id}-hint`}>
          <span className="hint">{lines ? `${lines} lines pasted` : "Nothing pasted yet"}</span>
          {value && (
            <button type="button" className="text-btn" onClick={() => onChange("")}>
              Clear
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Manual mode: one grade per category, all as percentages or all as letters. */
function ManualInput({ categories, grades, onChange }) {
  const kind = grades[0]?.isLetter ? "letter" : grades.length ? "percent" : null;
  const [type, setType] = useState(kind || "percent");
  const [draft, setDraft] = useState(() => Object.fromEntries(grades.map((g) => [g.categoryName, g.grade])));

  const commit = (nextDraft, nextType) => {
    const out = [];
    for (const c of categories) {
      const raw = (nextDraft[c.name] ?? "").trim();
      if (!raw) continue;
      if (nextType === "letter") {
        const up = raw.toUpperCase();
        if (!isLetterGrade(up)) continue;
        out.push({ categoryName: c.name, grade: up, isLetter: true, value: letterGradeToPoints(up) });
      } else {
        const v = parseFloat(raw);
        if (!Number.isFinite(v)) continue;
        out.push({ categoryName: c.name, grade: raw, isLetter: false, value: v });
      }
    }
    onChange(out);
  };

  return (
    <div className="manual">
      <div className="manual-type">
        <span className="label">Enter grades as</span>
        <Segmented
          label="Grade format"
          value={type}
          onChange={(t) => {
            setType(t);
            setDraft({});
            commit({}, t);
          }}
          options={[
            { value: "percent", label: "Percentages" },
            { value: "letter", label: "Letters" },
          ]}
        />
      </div>
      <div className="manual-list">
        {categories.map((c) => {
          const raw = draft[c.name] ?? "";
          const invalid =
            raw.trim() &&
            (type === "letter" ? !isLetterGrade(raw) : !Number.isFinite(parseFloat(raw)) || parseFloat(raw) < 0);
          return (
            <div key={c.name} className="manual-row">
              <label htmlFor={`m-${c._id || c.name}`}>
                <span className="manual-name">{c.name}</span>
                <span className="faint tnum">{c.weight}%</span>
              </label>
              <div className="affix manual-input">
                <input
                  id={`m-${c._id || c.name}`}
                  className="input tnum"
                  inputMode={type === "letter" ? "text" : "decimal"}
                  placeholder={type === "letter" ? "A-" : "92.5"}
                  value={raw}
                  maxLength={type === "letter" ? 2 : 7}
                  aria-invalid={invalid || undefined}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (type === "letter" && val && !/^[A-Fa-f][-+]?$/.test(val.trim())) return;
                    if (type === "percent" && !/^\d{0,4}(\.\d{0,2})?$/.test(val)) return;
                    const next = { ...draft, [c.name]: type === "letter" ? val.toUpperCase() : val };
                    setDraft(next);
                    commit(next, type);
                  }}
                />
                {type === "percent" && <span className="affix-suffix">%</span>}
              </div>
            </div>
          );
        })}
      </div>
      <p className="hint">
        {type === "letter"
          ? "Letters use the 4.0 scale (A = 4.0, A- = 3.7, B+ = 3.3, …), so the result comes out as grade points."
          : "Over 100% is fine if you got extra credit."}
      </p>
    </div>
  );
}

export default function GradeInput({ state, patch, error }) {
  const reduce = useReducedMotion();
  return (
    <div className="grade-input">
      <div className="step-head">
        <h2 className="step-title">Add your grades</h2>
        <p className="step-sub">Paste them straight from Blackboard, or type one grade per category if you already know them.</p>
      </div>
      <Segmented
        label="Input method"
        value={state.mode}
        onChange={(mode) => patch({ mode })}
        options={[
          { value: "blackboard", label: "Paste from Blackboard", icon: ClipboardPaste },
          { value: "manual", label: "Enter manually", icon: PencilLine },
        ]}
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={state.mode}
          initial={{ opacity: 0, y: reduce ? 0 : 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
          transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
        >
          {state.mode === "manual" ? (
            <ManualInput categories={state.categories} grades={state.manualGrades} onChange={(manualGrades) => patch({ manualGrades })} />
          ) : (
            <PasteInput value={state.rawGradeData} onChange={(rawGradeData) => patch({ rawGradeData })} error={error} />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
