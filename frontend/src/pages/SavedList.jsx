import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Plus, Search, Trash2 } from "lucide-react";
import Button from "../components/ui/Button";
import Dialog from "../components/ui/Dialog";
import { api } from "../lib/api";
import { assignmentCount, categoryCount, parseDate, relativeDate, savedGrade } from "../lib/format";
import { KEYS } from "../state/storage";
import { useToast } from "../state/toast";
import { useAuth } from "../state/auth";
import { hint, remember } from "../lib/hints";
import "./saved.css";

const SORTS = {
  recent: { label: "Most recent", fn: (a, b) => (parseDate(b.created_at) || 0) - (parseDate(a.created_at) || 0) || b.id - a.id },
  oldest: { label: "Oldest", fn: (a, b) => (parseDate(a.created_at) || 0) - (parseDate(b.created_at) || 0) || a.id - b.id },
  az: { label: "Name A to Z", fn: (a, b) => a.name.localeCompare(b.name) },
  za: { label: "Name Z to A", fn: (a, b) => b.name.localeCompare(a.name) },
  high: { label: "Highest grade", fn: (a, b) => (savedGrade(b).value ?? -1) - (savedGrade(a).value ?? -1) },
  low: { label: "Lowest grade", fn: (a, b) => (savedGrade(a).value ?? 999) - (savedGrade(b).value ?? 999) },
};

const ease = [0.23, 1, 0.32, 1];

export default function SavedList() {
  const toast = useToast();
  const { forget } = useAuth();
  const reduce = useReducedMotion();
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const [sort, setSort] = useState(() => localStorage.getItem("gf-saved-sort") || "recent");
  const [q, setQ] = useState("");
  const [confirm, setConfirm] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const lastViewed = sessionStorage.getItem(KEYS.lastViewed);
  const [expect] = useState(() => hint("savedCount", 3));
  useEffect(() => {
    if (list) remember("savedCount", list.length);
  }, [list]);

  useEffect(() => {
    let alive = true;
    api("/api/grades/saved")
      .then((d) => alive && setList(d || []))
      .catch((e) => {
        if (!alive) return;
        if (e.status === 401) forget();
        setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [forget]);

  useEffect(() => localStorage.setItem("gf-saved-sort", sort), [sort]);

  const shown = useMemo(() => {
    if (!list) return [];
    const needle = q.trim().toLowerCase();
    return [...list].filter((c) => !needle || c.name.toLowerCase().includes(needle)).sort((SORTS[sort] || SORTS.recent).fn);
  }, [list, q, sort]);

  const del = async () => {
    const c = confirm;
    setDeleting(true);
    try {
      await api(`/api/grades/${c.id}`, { method: "DELETE" });
      setList((l) => l.filter((x) => x.id !== c.id));
      if (String(c.id) === lastViewed) sessionStorage.removeItem(KEYS.lastViewed);
      toast(`Deleted “${c.name}”`, { tone: "neutral" });
      setConfirm(null);
    } catch (e) {
      toast(e.message, { tone: "bad" });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="page container saved">
      <header className="page-head">
        <div>
          <h1 className="page-title">Saved grades</h1>
          <p className="page-sub">Every class you've saved. Open one to update scores or play with what-ifs.</p>
        </div>
        <Button variant="primary" icon={Plus} to="/calculator">
          New calculation
        </Button>
      </header>

      {(list ? list.length > 0 : expect > 0 && !error) && (
        <div className="saved-tools" aria-busy={!list || undefined}>
          <div className="saved-search">
            <Search aria-hidden />
            <input className="input" placeholder="Search by name" aria-label="Search saved calculations" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="saved-sort">
            <span className="visually-hidden">Sort by</span>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
              {Object.entries(SORTS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {error && (
        <p className="callout callout-bad" role="alert">
          {error}
        </p>
      )}

      {!list && !error && (
        <div className="saved-list paper bound" aria-busy="true">
          {Array.from({ length: Math.min(Math.max(expect, 1), 8) }, (_, i) => i).map((i) => (
            <div key={i} className="saved-row saved-skel">
              <span className="skeleton" style={{ width: "40%", height: 14 }} />
              <span className="skeleton" style={{ width: 56, height: 20 }} />
            </div>
          ))}
        </div>
      )}

      {list && list.length === 0 && (
        <div className="empty paper bound">
          <h2>Nothing saved yet</h2>
          <p className="muted">Run a calculation and hit Save. It'll show up here so you can come back to it before the next exam.</p>
          <Button variant="primary" to="/calculator">
            Open the calculator
          </Button>
        </div>
      )}

      {list && list.length > 0 && (
        <ul className="saved-list paper bound">
          <AnimatePresence initial={false}>
            {shown.map((c, i) => {
              const g = savedGrade(c);
              const n = assignmentCount(c);
              const manual = c.results?.calculation_mode === "manual";
              return (
                <motion.li
                  key={c.id}
                  layout={reduce ? false : "position"}
                  initial={{ opacity: 0, y: reduce ? 0 : 6 }}
                  animate={{ opacity: 1, y: 0, transition: { duration: 0.3, ease, delay: Math.min(i, 8) * 0.03 } }}
                  exit={{ opacity: 0, transition: { duration: 0.14 } }}
                  className="saved-item"
                >
                  <Link to={`/grades/${c.id}`} className="saved-row" state={{ preview: c }} viewTransition>
                    <span className="saved-main course-tab">
                      <span className="saved-name">
                        {c.name}
                        {String(c.id) === lastViewed && <span className="badge">Last opened</span>}
                      </span>
                      <span className="saved-meta faint">
                        {relativeDate(c.created_at)} · {categoryCount(c)} categories
                        {manual ? " · entered manually" : ` · ${n} assignments`}
                      </span>
                    </span>
                    <span className="saved-grade tnum" data-tone={g.tone}>
                      {g.text}
                      {g.letter && <span className="saved-letter">{g.letter}</span>}
                    </span>
                  </Link>
                  <button type="button" className="icon-btn danger saved-del" aria-label={`Delete ${c.name}`} onClick={() => setConfirm(c)}>
                    <Trash2 aria-hidden />
                  </button>
                </motion.li>
              );
            })}
          </AnimatePresence>
          {shown.length === 0 && <li className="faint saved-none">No saved calculations match “{q}”.</li>}
        </ul>
      )}

      <Dialog
        open={!!confirm}
        onClose={() => !deleting && setConfirm(null)}
        title="Delete this calculation?"
        description={confirm ? `“${confirm.name}” and its what-if scores will be gone for good.` : ""}
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="danger" onClick={del} loading={deleting}>
              Delete
            </Button>
          </>
        }
      />
    </div>
  );
}
