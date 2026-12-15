import { useId, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown, Eye, EyeOff, Plus, RotateCcw, Trash2 } from "lucide-react";
import AnimatedNumber from "../ui/AnimatedNumber";
import Switch from "../ui/Switch";
import Button from "../ui/Button";
import PenRing from "../ui/PenRing";
import { useCalc } from "../../state/calculator";
import { useToast } from "../../state/toast";
import { hasScenario } from "../../lib/calculation";
import {
  LETTER_GRADES,
  categoryAssignments,
  categoryContribution,
  categoryStats,
  gpaToLetter,
  gradeTone,
  hypotheticalValue,
  isLetterGrade,
  letterGradeToPoints,
  manualOverall,
  neededOnRemaining,
  overallGrade,
  percentageToLetter,
  pointTotals,
  scoreKey,
} from "../../lib/grades";
import "./results.css";

const ease = [0.23, 1, 0.32, 1];
const fmtNum = (n) => (Number.isFinite(+n) ? +(+n).toFixed(2) : "–");

function Delta({ value }) {
  if (value == null || Math.abs(value) < 0.005) return null;
  const up = value > 0;
  return (
    <span className={`delta ${up ? "delta-up" : "delta-down"} tnum`}>
      {up ? "+" : "−"}
      {Math.abs(value).toFixed(2)}
      <span className="delta-note"> vs. your real grade</span>
    </span>
  );
}

const TARGETS = ["A", "A-", "B+", "B", "C"];

function TargetPlanner({ categories, ctx }) {
  const { state, patch } = useCalc();
  const id = useId();
  const target = parseFloat(state.targetGrade);
  const res = useMemo(
    () => (Number.isFinite(target) ? neededOnRemaining(categories, ctx, target) : null),
    [categories, ctx, target]
  );

  let msg = null;
  if (res) {
    if (res.remainingCount === 0) msg = { tone: "none", text: "Nothing left to grade, so your grade is what it is." };
    else if (res.needed == null) msg = { tone: "none", text: "The remaining work doesn't change your grade." };
    else if (res.needed > 100)
      msg = {
        tone: "bad",
        text: `Out of reach without extra credit. Perfect scores on everything left get you to ${res.ceiling.toFixed(1)}%.`,
      };
    else if (res.needed <= 0)
      msg = { tone: "good", text: `Locked in. Even zeros on what's left keep you at ${res.floor.toFixed(1)}%.` };
    else
      msg = {
        tone: res.needed > 90 ? "warn" : "ok",
        needed: res.needed,
        text: `average on the ${res.remainingCount} ${res.remainingCount === 1 ? "item" : "items"} left.`,
      };
  }

  return (
    <div className="planner">
      <label className="label" htmlFor={id}>
        What do you need?
      </label>
      <div className="planner-row">
        <div className="affix planner-input">
          <input
            id={id}
            className="input input-sm tnum"
            inputMode="decimal"
            placeholder="Target"
            value={state.targetGrade}
            onChange={(e) => /^\d{0,3}(\.\d{0,2})?$/.test(e.target.value) && patch({ targetGrade: e.target.value })}
          />
          <span className="affix-suffix">%</span>
        </div>
        <div className="planner-chips" role="group" aria-label="Pick a target letter grade">
          {TARGETS.map((l) => {
            const v = String(LETTER_GRADES[l].minPercent);
            return (
              <button key={l} type="button" className="chip chip-sm" aria-pressed={state.targetGrade === v} onClick={() => patch({ targetGrade: v })}>
                {l}
              </button>
            );
          })}
        </div>
      </div>
      {/* the answer's slot is held open, so a message appearing or changing length doesn't push
          the categories below it (on phones the summary sits above them) */}
      <div className="planner-slot">
      <AnimatePresence mode="wait" initial={false}>
        {msg && (
          <motion.p
            key={msg.text + (msg.needed ?? "")}
            className={`planner-msg tone-${msg.tone}`}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ duration: 0.18, ease }}
          >
            {msg.needed != null && <strong className="tnum">{msg.needed.toFixed(1)}% </strong>}
            {msg.text}
          </motion.p>
        )}
      </AnimatePresence>
      </div>
    </div>
  );
}

function Summary({ categories, state, toggleWhatIf }) {
  const realCtx = useMemo(
    () => ({ whatIf: false, hypotheticalScores: state.hypotheticalScores, hypotheticalAssignments: state.hypotheticalAssignments, hiddenAssignments: state.hiddenAssignments }),
    [state.hypotheticalScores, state.hypotheticalAssignments, state.hiddenAssignments]
  );
  const ctx = useMemo(() => ({ ...realCtx, whatIf: state.whatIfMode }), [realCtx, state.whatIfMode]);
  const real = overallGrade(categories, realCtx);
  const shown = overallGrade(categories, ctx);
  const { earned, possible } = pointTotals(categories, ctx);
  const letter = percentageToLetter(shown);
  const tone = gradeTone(shown);
  const scenario = hasScenario(state);

  return (
    <aside className="summary paper" aria-label="Grade summary">
      <div className="summary-top">
        <span className="summary-label">{state.whatIfMode ? "What-if grade" : "Current grade"}</span>
        {state.whatIfMode && scenario && <Delta value={shown != null && real != null ? shown - real : null} />}
      </div>
      <div className="summary-grade" data-tone={tone}>
        <AnimatedNumber value={shown} decimals={2} suffix="%" className="summary-number" />
        {letter && <PenRing className="summary-letter">{letter}</PenRing>}
      </div>
      <p className="summary-points faint tnum">
        {fmtNum(earned)} of {fmtNum(possible)} graded points
        {state.whatIfMode && scenario && real != null && <> · real grade {real.toFixed(2)}%</>}
      </p>

      <div className="summary-whatif">
        <div>
          <label htmlFor="whatif-switch" className="summary-whatif-title">
            What-if mode
          </label>
          <p className="hint">Try scores you haven't gotten yet, and add assignments that don't exist yet.</p>
        </div>
        <Switch id="whatif-switch" checked={state.whatIfMode} onChange={toggleWhatIf} label="What-if mode" />
      </div>

      <TargetPlanner categories={categories} ctx={ctx} />
    </aside>
  );
}

function ScoreCell({ a, categoryName, editable, hidden }) {
  const { state, setHypotheticalScore } = useCalc();
  const key = scoreKey(categoryName, a.name);
  const entry = state.hypotheticalScores[key];
  const hv = hypotheticalValue(entry);
  if (a.isHypothetical || !editable) {
    const s = a.isHypothetical ? a.score : a.status === "UPCOMING" ? null : a.score;
    return (
      <span className={`score tnum ${hidden ? "faint" : ""}`}>
        {s == null ? <span className="faint">–</span> : fmtNum(s)}
        <span className="faint"> / {fmtNum(a.total_points)}</span>
      </span>
    );
  }
  return (
    <span className="score score-edit tnum">
      <input
        className="input input-sm score-input"
        inputMode="decimal"
        aria-label={`What-if score for ${a.name}`}
        placeholder={a.status === "UPCOMING" ? "–" : String(fmtNum(a.score))}
        value={entry?.score ?? ""}
        data-changed={hv != null || undefined}
        onChange={(e) => {
          const v = e.target.value;
          if (!/^\d{0,5}(\.\d{0,2})?$/.test(v)) return;
          setHypotheticalScore(categoryName, a, v === "" ? null : v);
        }}
      />
      <span className="faint"> / {fmtNum(a.total_points)}</span>
    </span>
  );
}

function AssignmentRow({ a, category, ctx }) {
  const calc = useCalc();
  const toast = useToast();
  const reduce = useReducedMotion();
  const key = scoreKey(category.name, a.name);
  const hidden = calc.state.hiddenAssignments.includes(key);
  const hv = hypotheticalValue(calc.state.hypotheticalScores[key]);
  const counted = (() => {
    if (hidden) return null;
    if (ctx.whatIf && hv != null) return hv;
    if (a.status === "UPCOMING" && !a.isHypothetical) return null;
    return Number(a.score);
  })();
  const pct = counted != null && a.total_points > 0 ? (counted / a.total_points) * 100 : null;

  const del = () => {
    const before = calc.state;
    calc.removeAssignment(category.name, a.name);
    toast(`Removed “${a.name}”`, { action: { label: "Undo", onClick: () => calc.replace(before) } });
  };

  return (
    <motion.li
      className="a-row"
      data-hidden={hidden || undefined}
      layout={reduce ? false : "position"}
      initial={{ opacity: 0, y: reduce ? 0 : -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease }}
    >
      <span className="a-name">
        <span className="a-name-text">{a.name}</span>
        {a.isHypothetical && <span className="badge badge-accent">What-if</span>}
        {!a.isHypothetical && a.status === "UPCOMING" && <span className="badge">Upcoming</span>}
      </span>
      <ScoreCell a={a} categoryName={category.name} editable={ctx.whatIf} hidden={hidden} />
      <span className={`a-pct tnum tone-${gradeTone(pct)}`}>{pct == null ? "" : `${pct.toFixed(1)}%`}</span>
      <span className="a-actions">
        {ctx.whatIf && hv != null && !a.isHypothetical && (
          <button type="button" className="icon-btn" aria-label={`Reset ${a.name} to its real score`} onClick={() => calc.setHypotheticalScore(category.name, a, null)}>
            <RotateCcw aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label={hidden ? `Count ${a.name} again` : `Don't count ${a.name}`}
          aria-pressed={hidden}
          title={hidden ? "Count it again" : "Don't count this one"}
          onClick={() => calc.toggleHidden(category.name, a.name)}
        >
          {hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </button>
        <button type="button" className="icon-btn danger" aria-label={`Remove ${a.name}`} title="Remove" onClick={del}>
          <Trash2 aria-hidden />
        </button>
      </span>
    </motion.li>
  );
}

function AddWhatIf({ category, existing }) {
  const { addHypothetical } = useCalc();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", score: "", total: "" });
  const [err, setErr] = useState("");
  const reduce = useReducedMotion();

  const submit = (e) => {
    e.preventDefault();
    const name = f.name.trim();
    const score = parseFloat(f.score);
    const total = parseFloat(f.total);
    if (!name || !Number.isFinite(score) || !Number.isFinite(total)) return setErr("Fill in a name, a score, and the points it's out of.");
    if (total <= 0) return setErr("Points possible has to be more than 0.");
    if (existing.some((a) => a.name.toLowerCase() === name.toLowerCase())) return setErr("There's already an assignment with that name here.");
    addHypothetical({ name, score, total_points: total, status: "HYPOTHETICAL", categoryName: category.name, isHypothetical: true });
    setF({ name: "", score: "", total: f.total });
    setErr("");
  };

  if (!open)
    return (
      <button type="button" className="add-whatif" onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Add a what-if assignment
      </button>
    );

  return (
    <motion.form
      className="whatif-form"
      onSubmit={submit}
      initial={{ opacity: 0, y: reduce ? 0 : -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease }}
    >
      <input
        className="input input-sm"
        placeholder="e.g. Final exam"
        aria-label="Assignment name"
        value={f.name}
        maxLength={120}
        autoFocus
        onChange={(e) => setF({ ...f, name: e.target.value })}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
      />
      <input className="input input-sm tnum" inputMode="decimal" placeholder="Score" aria-label="Score" value={f.score} onChange={(e) => /^\d{0,5}(\.\d{0,2})?$/.test(e.target.value) && setF({ ...f, score: e.target.value })} />
      <input className="input input-sm tnum" inputMode="decimal" placeholder="Out of" aria-label="Points possible" value={f.total} onChange={(e) => /^\d{0,5}(\.\d{0,2})?$/.test(e.target.value) && setF({ ...f, total: e.target.value })} />
      <Button type="submit" size="sm" variant="primary">
        Add
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Done
      </Button>
      {err && <p className="error-text whatif-err">{err}</p>}
    </motion.form>
  );
}

function CategoryBlock({ category, categories, ctx, index }) {
  const [open, setOpen] = useState(true);
  const reduce = useReducedMotion();
  const stats = categoryStats(category, ctx);
  const contribution = categoryContribution(category, categories, ctx);
  const items = categoryAssignments(category, ctx);
  const bodyId = useId();

  return (
    <motion.section
      className="cat"
      data-open={open}
      initial={{ opacity: 0, y: reduce ? 0 : 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease, delay: Math.min(index, 6) * 0.05 }}
    >
      <button type="button" className="cat-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)}>
        <span className="cat-title">
          <span className="cat-name">{category.name}</span>
          <span className="cat-meta faint tnum">
            {fmtNum(category.weight)}% of grade · {stats.counted} graded{stats.upcoming ? ` · ${stats.upcoming} upcoming` : ""}
          </span>
        </span>
        <span className="cat-right">
          <span className="cat-grade" data-tone={gradeTone(stats.grade)}>
            <AnimatedNumber value={stats.grade} decimals={1} suffix="%" fallback="No grades" />
          </span>
          <span className="cat-contrib faint tnum">
            {contribution != null ? `${contribution.toFixed(1)} pts toward final` : "not counted yet"}
          </span>
        </span>
        <ChevronDown className="cat-chev" aria-hidden />
      </button>
      <div className="cat-bar" aria-hidden>
        <motion.span
          initial={false}
          animate={{ scaleX: stats.grade != null ? Math.min(stats.grade, 100) / 100 : 0 }}
          transition={{ type: "spring", duration: 0.6, bounce: 0 }}
          data-tone={gradeTone(stats.grade)}
        />
      </div>
      <div className="cat-body" id={bodyId}>
        <div>
          {items.length ? (
            <ul className="a-list">
              <AnimatePresence initial={false}>
                {items.map((a) => (
                  <AssignmentRow key={a.name} a={a} category={category} ctx={ctx} />
                ))}
              </AnimatePresence>
            </ul>
          ) : (
            <p className="cat-empty faint">No assignments in this category.</p>
          )}
          {ctx.whatIf && <AddWhatIf category={category} existing={items} />}
        </div>
      </div>
    </motion.section>
  );
}

/** Manual mode: edit the one grade per category in place. */
function ManualResults({ state, setManualGrade }) {
  const { value, isGPA } = manualOverall(state.categories, state.manualGrades);
  const isLetterMode = state.manualGrades[0]?.isLetter ?? false;
  const letter = value == null ? null : isGPA ? gpaToLetter(value) : percentageToLetter(value);

  return (
    <div className="results results-manual">
      <aside className="summary paper" aria-label="Grade summary">
        <span className="summary-label">{isGPA ? "Weighted grade points" : "Weighted grade"}</span>
        <div className="summary-grade" data-tone={isGPA ? gradeTone(value != null ? value * 25 : null) : gradeTone(value)}>
          <AnimatedNumber value={value} decimals={2} suffix={isGPA ? "" : "%"} className="summary-number" />
          {letter && <PenRing className="summary-letter">{letter}</PenRing>}
        </div>
        <p className="summary-points faint">{isGPA ? "On the 4.0 scale" : "Weighted by your category weights"}</p>
      </aside>
      <div className="cats paper bound">
        <section className="manual-results">
          <h3 className="manual-results-title">Your grades by category</h3>
          <ul>
            {state.categories.map((c) => {
              const g = state.manualGrades.find((m) => m.categoryName === c.name);
              const raw = g?.grade ?? "";
              return (
                <li key={c.name}>
                  <span>
                    <span className="cat-name">{c.name}</span>
                    <span className="faint tnum"> · {fmtNum(c.weight)}%</span>
                  </span>
                  <span className="affix manual-edit">
                    <input
                      className="input input-sm tnum"
                      aria-label={`Grade for ${c.name}`}
                      value={raw}
                      inputMode={isLetterMode ? "text" : "decimal"}
                      maxLength={isLetterMode ? 2 : 7}
                      onChange={(e) => {
                        const v = isLetterMode ? e.target.value.toUpperCase() : e.target.value;
                        if (isLetterMode && v && !/^[A-F][-+]?$/.test(v)) return;
                        if (!isLetterMode && !/^\d{0,4}(\.\d{0,2})?$/.test(v)) return;
                        setManualGrade({
                          categoryName: c.name,
                          grade: v,
                          isLetter: isLetterMode,
                          value: isLetterMode ? (isLetterGrade(v) ? letterGradeToPoints(v) : null) : v === "" ? null : parseFloat(v),
                        });
                      }}
                    />
                    {!isLetterMode && <span className="affix-suffix">%</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}

export default function Results() {
  const calc = useCalc();
  const { state } = calc;
  const ctx = useMemo(
    () => ({
      whatIf: state.whatIfMode,
      hypotheticalScores: state.hypotheticalScores,
      hypotheticalAssignments: state.hypotheticalAssignments,
      hiddenAssignments: state.hiddenAssignments,
    }),
    [state.whatIfMode, state.hypotheticalScores, state.hypotheticalAssignments, state.hiddenAssignments]
  );

  if (state.mode === "manual") return <ManualResults state={state} setManualGrade={calc.setManualGrade} />;

  return (
    <div className="results">
      <Summary categories={state.categories} state={state} toggleWhatIf={calc.toggleWhatIf} />
      <div className="cats paper bound">
        {state.categories.map((c, i) => (
          <CategoryBlock key={c.name} category={c} categories={state.categories} ctx={ctx} index={i} />
        ))}
      </div>
    </div>
  );
}
