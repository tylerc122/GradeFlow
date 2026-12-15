import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useBlocker, useLocation, useNavigate, useParams } from "react-router";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Check, Copy, Pencil } from "lucide-react";
import Results from "../components/calc/Results";
import SaveDialog from "../components/calc/SaveDialog";
import Button from "../components/ui/Button";
import Dialog from "../components/ui/Dialog";
import { CalcProvider, useCalc } from "../state/calculator";
import { useToast } from "../state/toast";
import { useAuth } from "../state/auth";
import { KEYS } from "../state/storage";
import { api } from "../lib/api";
import { buildSavePayload, buildUpdatePayload, hydrate } from "../lib/calculation";
import { shortDate } from "../lib/format";
import NotFound from "./NotFound";
import "./calculator.css";
import "./saved.css";

const snapshot = (s) =>
  JSON.stringify([s.categories, s.manualGrades, s.hypotheticalScores, s.hypotheticalAssignments, s.hiddenAssignments]);

function Title({ name, onRename }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(name);
  const commit = () => {
    const n = v.trim();
    setEditing(false);
    if (n && n !== name) onRename(n);
    else setV(name);
  };
  if (editing)
    return (
      <input
        className="input title-input"
        value={v}
        maxLength={200}
        autoFocus
        aria-label="Calculation name"
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setV(name);
            setEditing(false);
          }
        }}
      />
    );
  return (
    <h1 className="page-title title-edit">
      {name}
      <button
        type="button"
        className="icon-btn"
        aria-label="Rename"
        onClick={() => {
          setV(name);
          setEditing(true);
        }}
      >
        <Pencil aria-hidden />
      </button>
    </h1>
  );
}

function Editor({ calc, onSaved }) {
  const { state } = useCalc();
  const toast = useToast();
  const { verify } = useAuth();
  const nav = useNavigate();
  const [baseline, setBaseline] = useState(() => snapshot(state));
  const [name, setName] = useState(calc.name);
  const [saving, setSaving] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const dirty = snapshot(state) !== baseline || name !== calc.name;

  const save = useCallback(async () => {
    setSaving(true);
    try {
      if (!(await verify())) return false;
      await api(`/api/grades/${calc.id}`, { method: "PUT", json: buildUpdatePayload({ ...calc, name }, state) });
      setBaseline(snapshot(state));
      onSaved({ ...calc, name });
      toast("Changes saved", { tone: "good" });
      return true;
    } catch (e) {
      toast(e.message, { tone: "bad" });
      return false;
    } finally {
      setSaving(false);
    }
  }, [calc, name, state, onSaved, toast, verify]);

  const saveCopy = async (copyName) => {
    setCopying(true);
    try {
      if (!(await verify())) return;
      const r = await api("/api/grades/save", { method: "POST", json: buildSavePayload(copyName, state) });
      setCopyOpen(false);
      toast("Saved a copy", { tone: "good", action: { label: "Open", onClick: () => nav(`/grades/${r.id}`) } });
    } finally {
      setCopying(false);
    }
  };

  // Don't lose edits: warn on tab close, and ask before navigating away inside the app.
  useEffect(() => {
    if (!dirty) return;
    const h = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);

  return (
    <div className="page container calc calc-wide">
      <Link to="/grades" className="back-link">
        <ArrowLeft aria-hidden /> Saved grades
      </Link>
      <header className="calc-head">
        <div className="saved-title">
          <Title name={name} onRename={setName} />
          <p className="page-sub">
            Saved {shortDate(calc.created_at)}
            {state.mode === "manual" ? " · entered manually" : ""}
          </p>
        </div>
        <div className="calc-head-actions">
          <AnimatePresence initial={false}>
            {dirty && (
              <motion.span
                className="unsaved"
                initial={{ opacity: 0, x: 6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              >
                <span className="unsaved-dot" aria-hidden /> Unsaved changes
              </motion.span>
            )}
          </AnimatePresence>
          <Button variant="ghost" icon={Copy} onClick={() => setCopyOpen(true)}>
            Save a copy
          </Button>
          <Button variant={dirty ? "primary" : "secondary"} icon={dirty ? undefined : Check} onClick={save} loading={saving} disabled={!dirty}>
            {dirty ? "Save changes" : "Saved"}
          </Button>
        </div>
      </header>

      <Results />

      <SaveDialog
        open={copyOpen}
        onClose={() => setCopyOpen(false)}
        onSave={saveCopy}
        saving={copying}
        title="Save a copy"
        defaultName={`${name} (copy)`}
        cta="Save copy"
      />

      <Dialog
        open={blocker.state === "blocked"}
        onClose={() => blocker.reset?.()}
        title="Save your changes?"
        description="You changed this calculation since you last saved it."
        actions={
          <>
            <Button variant="ghost" onClick={() => blocker.reset?.()}>
              Keep editing
            </Button>
            <Button variant="secondary" onClick={() => blocker.proceed?.()}>
              Discard
            </Button>
            <Button
              variant="primary"
              loading={saving}
              onClick={async () => {
                if (await save()) blocker.proceed?.();
              }}
            >
              Save and leave
            </Button>
          </>
        }
      />
    </div>
  );
}

/**
 * Same frame as the editor, so nothing moves when the calculation arrives: the real back link,
 * the name and date already known from the list row you clicked, the real (disabled) buttons,
 * and one ruled block per category sized by how many assignments it's likely to have.
 */
function EditorSkeleton({ preview }) {
  const cats = Math.min(Math.max(preview?.category_count ?? 3, 1), 8);
  const rows = preview ? Math.max(1, Math.round((preview.assignment_count ?? 0) / cats)) : 3;
  return (
    <div className="page container calc calc-wide" aria-busy="true">
      <Link to="/grades" className="back-link">
        <ArrowLeft aria-hidden /> Saved grades
      </Link>
      <header className="calc-head">
        <div className="saved-title">
          <h1 className="page-title title-edit">
            {preview ? preview.name : <span className="skeleton skel-title" />}
            <span className="icon-btn" aria-hidden />
          </h1>
          <p className="page-sub">{preview ? `Saved ${shortDate(preview.created_at)}` : <span className="skeleton skel-line" />}</p>
        </div>
        <div className="calc-head-actions">
          <Button variant="ghost" icon={Copy} disabled>
            Save a copy
          </Button>
          <Button variant="secondary" icon={Check} disabled>
            Saved
          </Button>
        </div>
      </header>
      <div className="results" aria-hidden>
        <div className="summary paper summary-skel">
          <span className="skeleton skel-label" />
          <span className="skeleton skel-figure" />
          <span className="skeleton skel-line" />
        </div>
        <div className="cats paper bound">
          {Array.from({ length: cats }, (_, i) => (
            <section key={i} className="cat cat-skel" style={{ "--rows": rows }}>
              <span className="skeleton skel-line" />
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function SavedCalculation() {
  const { id } = useParams();
  const preview = useLocation().state?.preview;
  const { forget } = useAuth();
  const [res, setRes] = useState({ id: null });
  const current = res.id === id ? res : { id, calc: null, error: null };
  const { calc, error } = current;
  const setCalc = useCallback((c) => setRes({ id, calc: c, error: null }), [id]);

  useEffect(() => {
    let alive = true;
    api(`/api/grades/${encodeURIComponent(id)}`)
      .then((d) => {
        if (!alive) return;
        setRes({ id, calc: d, error: null });
        sessionStorage.setItem(KEYS.lastViewed, String(d.id));
      })
      .catch((e) => {
        if (!alive) return;
        if (e.status === 401) forget();
        setRes({ id, calc: null, error: e.status === 404 ? 404 : e.message });
      });
    return () => {
      alive = false;
    };
  }, [id, forget]);

  const initial = useMemo(() => (calc ? hydrate(calc) : null), [calc]);

  if (error === 404) return <NotFound />;
  if (error)
    return (
      <div className="page container">
        <Link to="/grades" className="back-link">
          <ArrowLeft aria-hidden /> Saved grades
        </Link>
        <h1 className="page-title">Couldn't open it</h1>
        <p className="page-sub">{error}</p>
      </div>
    );

  if (!calc) return <EditorSkeleton preview={preview?.id === Number(id) ? preview : null} />;

  return (
    <CalcProvider key={calc.id} initial={initial}>
      <Editor calc={calc} onSaved={setCalc} />
    </CalcProvider>
  );
}
