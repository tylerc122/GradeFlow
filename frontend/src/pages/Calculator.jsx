import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeft, ArrowRight, RotateCcw, Save } from "lucide-react";
import Stepper from "../components/calc/Stepper";
import CategorySetup from "../components/calc/CategorySetup";
import GradeInput from "../components/calc/GradeInput";
import Categorize from "../components/calc/Categorize";
import Results from "../components/calc/Results";
import SaveDialog from "../components/calc/SaveDialog";
import Button from "../components/ui/Button";
import Dialog from "../components/ui/Dialog";
import { useCalc } from "../state/calculator";
import { useToast } from "../state/toast";
import { useAuth } from "../state/auth";
import { api } from "../lib/api";
import { buildSavePayload } from "../lib/calculation";
import { validateCategories } from "../lib/grades";
import { SAMPLE } from "../lib/sample";
import { uid } from "../lib/ids";
import "./calculator.css";

const STEPS = ["Syllabus", "Grades", "Sort", "Result"];
const ease = [0.23, 1, 0.32, 1];


/** Header values must be Latin-1; JSON's \u escapes keep accented category names intact. */
const asciiJSON = (v) => JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** Give every parsed assignment an id and a unique name (the name is how what-if scores are keyed). */
function prepare(assignments) {
  const seen = new Map();
  return assignments.map((a) => {
    const base = String(a.name || "Untitled").trim();
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return { ...a, name: n > 1 ? `${base} (${n})` : base, _id: uid("a") };
  });
}

export default function Calculator() {
  const calc = useCalc();
  const { state, patch, step, setStep, parsed, setParsed, uncategorized, setUncategorized } = calc;
  const toast = useToast();
  const { verify } = useAuth();
  const nav = useNavigate();
  const reduce = useReducedMotion();
  const [error, setError] = useState(null);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [dir, setDir] = useState(1);
  const topRef = useRef(null);

  // Older persisted state may lack row ids.
  useEffect(() => {
    if (state.categories.some((c) => !c._id)) calc.setCategories((cs) => cs.map((c) => (c._id ? c : { ...c, _id: uid("cat") })));
  }, [state.categories, calc]);

  const go = (next) => {
    setDir(next > step ? 1 : -1);
    setError(null);
    setShowErrors(false);
    setStep(next);
    requestAnimationFrame(() => {
      const top = topRef.current?.getBoundingClientRect().top ?? 0;
      if (top < 0) window.scrollTo({ top: window.scrollY + top - 80, behavior: reduce ? "auto" : "smooth" });
    });
  };

  const parse = async () => {
    // Same paste as last time: keep the sorting, just account for categories that changed.
    if (parsed?.raw === state.rawGradeData) {
      const known = new Set([...uncategorized, ...state.categories.flatMap((c) => c.assignments || [])].map((a) => a._id));
      const orphans = parsed.assignments.filter((a) => !known.has(a._id));
      if (orphans.length) setUncategorized([...uncategorized, ...orphans]);
      return true;
    }
    setBusy(true);
    try {
      const data = await api("/api/grades/calculate/raw", {
        method: "POST",
        body: state.rawGradeData,
        headers: {
          "Content-Type": "text/plain",
          "X-Grade-Categories": asciiJSON(state.categories.map((c) => c.name)),
        },
      });
      const assignments = prepare(data?.assignments || []);
      if (!assignments.length) {
        setError("Couldn't find any assignments in that paste. Make sure you copied the whole Grades page.");
        return false;
      }
      setParsed({ raw: state.rawGradeData, assignments });
      setUncategorized(assignments);
      calc.patch((s) => ({
        categories: s.categories.map((c) => ({ ...c, assignments: [] })),
        hypotheticalScores: {},
        hiddenAssignments: [],
      }));
      return true;
    } catch (e) {
      setError(
        e.status === 400
          ? "Couldn't read those grades. Copy the entire Grades page from Blackboard and paste it again."
          : e.message
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const next = async () => {
    setShowErrors(true);
    if (step === 0) {
      const v = validateCategories(state.categories);
      if (!v.ok) {
        setError(
          !state.categories.length
            ? "Add at least one category."
            : v.missingName
              ? "Every category needs a name."
              : v.duplicate
                ? "Two categories have the same name."
                : v.badWeight
                  ? "Each weight has to be between 0 and 100."
                  : "Weights need to add up to exactly 100%."
        );
        return;
      }
      calc.setCategories((cs) => cs.map((c) => ({ ...c, name: c.name.trim(), weight: parseFloat(c.weight) })));
      return go(1);
    }
    if (step === 1) {
      if (state.mode === "manual") {
        if (!state.manualGrades.length) return setError("Enter a grade for at least one category.");
        return go(3);
      }
      const lines = state.rawGradeData.split("\n").filter((l) => l.trim()).length;
      if (!state.rawGradeData.trim()) return setError("Paste your grades first.");
      if (lines < 4) return setError("That doesn't look like a full Grades page. Copy everything on it and paste again.");
      if (await parse()) go(2);
      return;
    }
    if (step === 2) {
      if (uncategorized.length) return;
      return go(3);
    }
  };

  const back = () => {
    if (step === 3) return go(state.mode === "manual" ? 1 : 2);
    go(step - 1);
  };

  const save = async (name) => {
    setSaving(true);
    try {
      // a stale tab from someone who since logged out must not save their draft into this account
      if (!(await verify())) return;
      const r = await api("/api/grades/save", { method: "POST", json: buildSavePayload(name, state) });
      setSaveOpen(false);
      toast("Saved to your grades", { tone: "good", action: { label: "View", onClick: () => nav(`/grades/${r.id}`) } });
    } finally {
      setSaving(false);
    }
  };

  const view = (() => {
    switch (step) {
      case 0:
        return <CategorySetup categories={state.categories} onChange={calc.setCategories} showErrors={showErrors} />;
      case 1:
        return <GradeInput state={state} patch={patch} error={error} />;
      case 2:
        return (
          <Categorize
            categories={state.categories}
            setCategories={calc.setCategories}
            uncategorized={uncategorized}
            setUncategorized={setUncategorized}
            showErrors={showErrors}
          />
        );
      default:
        return <Results />;
    }
  })();

  const isResults = step === 3;

  return (
    <div className={`page calc container ${isResults ? "calc-wide" : ""}`} ref={topRef}>
      <header className="calc-head">
        <div>
          <h1 className="page-title">{isResults ? "Your grade" : "Grade calculator"}</h1>
          {isResults && (
            <p className="page-sub">
              {state.mode === "manual"
                ? "Change any category's grade and the total follows."
                : "Flip on what-if mode to try scores, or set a target to see what you need."}
            </p>
          )}
        </div>
        {isResults && (
          <div className="calc-head-actions">
            <Button variant="ghost" icon={RotateCcw} onClick={() => setResetOpen(true)}>
              Start over
            </Button>
            <Button variant="primary" icon={Save} onClick={() => setSaveOpen(true)}>
              Save
            </Button>
          </div>
        )}
      </header>

      <Stepper steps={STEPS} current={step} onJump={go} skipped={state.mode === "manual" ? [2] : []} />

      <div className={isResults ? "calc-stage" : "calc-stage paper bound"} aria-busy={busy || undefined}>
        {/* The old step leaves at once and the new one slides in from the side you're going,
            while the tab underline travels: no blank gap waiting on an exit. */}
        <motion.div
          key={step}
          initial={{ opacity: 0, x: reduce ? 0 : dir * 14 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.24, ease }}
        >
          {view}
        </motion.div>

        <AnimatePresence>
          {busy && (
            <motion.div
              className="calc-busy"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              role="status"
            >
              <span className="btn-spinner" aria-hidden />
              Reading your grades…
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {error && (
          <motion.p
            className="callout callout-bad calc-error"
            role="alert"
            initial={{ opacity: 0, y: reduce ? 0 : 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.18, ease }}
          >
            {error}
          </motion.p>
        )}
      </AnimatePresence>

      {!isResults && (
        <div className="calc-nav">
          <div className="calc-nav-inner">
            {step > 0 ? (
              <Button variant="ghost" icon={ArrowLeft} onClick={back}>
                Back
              </Button>
            ) : (
              <span />
            )}
            <div className="calc-nav-right">
              {step === 1 && state.mode === "blackboard" && !state.rawGradeData && (
                <Button variant="ghost" onClick={() => patch({ rawGradeData: SAMPLE })}>
                  Try sample grades
                </Button>
              )}
              <Button variant="primary" iconRight={ArrowRight} onClick={next} loading={busy} className="calc-next">
                {step === 2 ? "See my grade" : step === 1 && state.mode === "manual" ? "See my grade" : "Continue"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {isResults && (
        <div className="calc-foot">
          <Button variant="ghost" icon={ArrowLeft} onClick={back}>
            {state.mode === "manual" ? "Back to grades" : "Back to sorting"}
          </Button>
        </div>
      )}

      <SaveDialog open={saveOpen} onClose={() => setSaveOpen(false)} onSave={save} saving={saving} />
      <Dialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Start over?"
        description="This clears your categories, pasted grades, and what-if scores. Anything you saved stays saved."
        actions={
          <>
            <Button variant="ghost" onClick={() => setResetOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setResetOpen(false);
                calc.reset();
              }}
            >
              Start over
            </Button>
          </>
        }
      />
    </div>
  );
}
