import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, ArrowUpRight, Eye, EyeOff, LogOut, Plus } from "lucide-react";
import Button from "../components/ui/Button";
import Dialog from "../components/ui/Dialog";
import AnimatedNumber from "../components/ui/AnimatedNumber";
import TrendChart from "../components/dash/TrendChart";
import { api } from "../lib/api";
import { assignmentCount, parseDate, relativeDate, savedGrade, shortDate } from "../lib/format";
import { gpaToLetter } from "../lib/grades";
import { useAuth } from "../state/auth";
import { useGPA } from "../state/gpa";
import { useToast } from "../state/toast";
import "./dashboard.css";
import "./saved.css";

const PHRASE = "DELETE MY ACCOUNT";
const ease = [0.23, 1, 0.32, 1];

function Section({ children, className = "", i = 0 }) {
  const reduce = useReducedMotion();
  return (
    <motion.section
      className={className}
      initial={{ opacity: 0, y: reduce ? 0 : 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease, delay: i * 0.06 }}
    >
      {children}
    </motion.section>
  );
}

function GpaBlock() {
  const g = useGPA();
  const s = g.saved;
  const val = (k) => (s ? parseFloat(k === "overall" ? s.overallGPA : s.majorGPA) : null);
  const row = (k, label) => {
    const v = val(k);
    const hidden = g.hidden[k];
    return (
      <div className="dash-gpa-row">
        <span className="muted">{label}</span>
        <span className="dash-gpa-val tnum" data-hidden={hidden || undefined}>
          {hidden ? "•.••" : v && v > 0 ? v.toFixed(2) : "–"}
          {!hidden && v > 0 && <span className="saved-letter">{gpaToLetter(v)}</span>}
        </span>
        <button type="button" className="icon-btn" aria-label={hidden ? `Show ${label}` : `Hide ${label}`} aria-pressed={hidden} onClick={() => g.toggleHidden(k)}>
          {hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </button>
      </div>
    );
  };
  return (
    <div className="dash-card panel">
      <div className="dash-card-head">
        <h2>GPA</h2>
        <Link to="/gpa" className="dash-more">
          {s ? "Edit" : "Set up"} <ArrowRight aria-hidden />
        </Link>
      </div>
      {g.loading ? (
        <span className="skeleton" style={{ display: "block", height: 80 }} />
      ) : s ? (
        <>
          {row("overall", "Overall")}
          {row("major", "Major")}
          <p className="hint">Updated {shortDate(s.created_at)} · {(s.courses || []).length} courses</p>
        </>
      ) : (
        <p className="muted dash-empty-text">Add your courses once and your overall and major GPA live here.</p>
      )}
    </div>
  );
}

function DeleteAccount() {
  const { forget } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const run = async () => {
    if (typed !== PHRASE) return setErr("Type the phrase exactly to confirm.");
    setBusy(true);
    setErr("");
    try {
      await api("/api/users/me", { method: "DELETE", json: { feedback: feedback.trim().slice(0, 1000) } });
      forget();
      toast("Your account and everything in it is deleted.", { tone: "neutral" });
      window.location.assign("/");
    } catch (e) {
      if (e.status === 401) {
        forget();
        window.location.assign("/login");
        return;
      }
      setErr(e.message);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="danger-zone">
        <div>
          <h3>Delete account</h3>
          <p className="muted">Removes your account, every saved calculation, and your GPA. This can't be undone.</p>
        </div>
        <Button variant="secondary" className="danger-btn" onClick={() => setOpen(true)}>
          Delete account
        </Button>
      </div>
      <Dialog
        open={open}
        onClose={() => !busy && setOpen(false)}
        title="Delete your account?"
        description="Everything goes: your saved calculations, your GPA, and your login. There's no undo."
        actions={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={run} loading={busy} disabled={typed !== PHRASE}>
              Delete forever
            </Button>
          </>
        }
      >
        <div className="field">
          <label className="label" htmlFor="del-reason">
            Anything we could've done better? <span className="faint">(optional)</span>
          </label>
          <textarea id="del-reason" className="textarea" rows={3} maxLength={1000} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="del-confirm">
            Type <strong className="confirm-phrase">{PHRASE}</strong> to confirm
          </label>
          <input id="del-confirm" className="input" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} aria-invalid={!!err || undefined} />
          {err && <span className="error-text">{err}</span>}
        </div>
      </Dialog>
    </>
  );
}

export default function Dashboard() {
  const { user, logout, forget } = useAuth();
  const [list, setList] = useState(null);
  const [error, setError] = useState("");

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

  const data = useMemo(() => {
    if (!list) return null;
    const sorted = [...list].sort((a, b) => (parseDate(b.created_at) || 0) - (parseDate(a.created_at) || 0) || b.id - a.id);
    const pct = sorted.filter((c) => !savedGrade(c).points && savedGrade(c).value != null);
    const avg = pct.length ? pct.reduce((s, c) => s + savedGrade(c).value, 0) / pct.length : null;
    return {
      recent: sorted.slice(0, 4),
      latest: pct[0] ? savedGrade(pct[0]).value : null,
      latestName: pct[0]?.name,
      avg,
      assignments: list.reduce((n, c) => n + assignmentCount(c), 0),
      trend: [...pct].reverse().map((c) => ({ grade: savedGrade(c).value, date: c.created_at, name: c.name })),
    };
  }, [list]);

  const first = (user?.name || "").trim().split(/\s+/)[0];

  return (
    <div className="page container dash">
      <header className="page-head">
        <div>
          <h1 className="page-title">{first ? `Hey, ${first}` : "Dashboard"}</h1>
          <p className="page-sub">{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p>
        </div>
        <Button variant="primary" icon={Plus} to="/calculator">
          New calculation
        </Button>
      </header>

      {error && (
        <p className="callout callout-bad" role="alert">
          {error}
        </p>
      )}

      <Section className="dash-stats" i={0}>
        <div className="dash-stat">
          <span className="dash-stat-label">Latest grade</span>
          <span className="dash-stat-val">{data ? <AnimatedNumber value={data.latest} decimals={1} suffix="%" /> : <span className="skeleton dash-skel" />}</span>
          <span className="faint dash-stat-sub">{data?.latestName || "Nothing saved yet"}</span>
        </div>
        <div className="dash-stat">
          <span className="dash-stat-label">Average</span>
          <span className="dash-stat-val">{data ? <AnimatedNumber value={data.avg} decimals={1} suffix="%" /> : <span className="skeleton dash-skel" />}</span>
          <span className="faint dash-stat-sub">Across saved classes</span>
        </div>
        <div className="dash-stat">
          <span className="dash-stat-label">Saved</span>
          <span className="dash-stat-val">{data ? <AnimatedNumber value={list.length} decimals={0} /> : <span className="skeleton dash-skel" />}</span>
          <span className="faint dash-stat-sub tnum">{data ? `${data.assignments} assignments tracked` : ""}</span>
        </div>
      </Section>

      <div className="dash-grid">
        <Section className="dash-card panel dash-trend" i={1}>
          <div className="dash-card-head">
            <h2>Grades over time</h2>
          </div>
          {data && data.trend.length >= 2 ? (
            <TrendChart points={data.trend} />
          ) : (
            <p className="muted dash-empty-text">{data ? "Save a couple of calculations and you'll see the trend here." : ""}</p>
          )}
        </Section>

        <Section i={2}>
          <GpaBlock />
        </Section>

        <Section className="dash-card panel dash-recent" i={3}>
          <div className="dash-card-head">
            <h2>Recent</h2>
            <Link to="/grades" className="dash-more">
              All saved <ArrowRight aria-hidden />
            </Link>
          </div>
          {data && data.recent.length === 0 && <p className="muted dash-empty-text">Your saved calculations will show up here.</p>}
          <ul className="dash-recent-list">
            {data?.recent.map((c) => {
              const g = savedGrade(c);
              return (
                <li key={c.id}>
                  <Link to={`/grades/${c.id}`} className="dash-recent-row">
                    <span className="dash-recent-name">
                      <span>{c.name}</span>
                      <span className="faint">{relativeDate(c.created_at)}</span>
                    </span>
                    <span className="saved-grade tnum" data-tone={g.tone}>
                      {g.text}
                    </span>
                    <ArrowUpRight className="saved-go" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Section>

        <Section className="dash-card panel dash-account" i={4}>
          <div className="dash-card-head">
            <h2>Account</h2>
          </div>
          <div className="dash-account-row">
            {user?.profile_picture ? (
              <img src={user.profile_picture} alt="" className="dash-avatar" referrerPolicy="no-referrer" width={40} height={40} />
            ) : (
              <span className="dash-avatar dash-avatar-fallback" aria-hidden>
                {(user?.name || user?.email || "?").charAt(0).toUpperCase()}
              </span>
            )}
            <div className="dash-account-id">
              <strong>{user?.name}</strong>
              <span className="faint">{user?.email}</span>
            </div>
            <Button variant="ghost" icon={LogOut} onClick={logout}>
              Log out
            </Button>
          </div>
          <DeleteAccount />
        </Section>
      </div>
    </div>
  );
}
