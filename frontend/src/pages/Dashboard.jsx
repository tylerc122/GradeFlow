import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Eye, EyeOff, LogOut, Plus } from "lucide-react";
import Button from "../components/ui/Button";
import Dialog from "../components/ui/Dialog";
import AnimatedNumber from "../components/ui/AnimatedNumber";
import TrendChart from "../components/dash/TrendChart";
import { api } from "../lib/api";
import { parseDate, shortDate, savedGrade } from "../lib/format";
import PenRing from "../components/ui/PenRing";
import { hint, remember } from "../lib/hints";
import { gpaToLetter, percentageToLetter } from "../lib/grades";
import { useAuth } from "../state/auth";
import { useGPA } from "../state/gpa";
import { useToast } from "../state/toast";
import "./dashboard.css";
import "./saved.css";

const PHRASE = "DELETE MY ACCOUNT";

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
    <section className="dash-block" aria-labelledby="dash-gpa">
      <div className="dash-block-head">
        <h2 id="dash-gpa">GPA</h2>
        <Link to="/gpa" className="dash-more" viewTransition>
          {s ? "Edit" : "Set up"}
        </Link>
      </div>
      {g.loading || !g.ready ? (
        <div aria-hidden>
          {["Overall", "Major"].map((k) => (
            <div key={k} className="dash-gpa-row">
              <span className="muted">{k}</span>
              <span className="dash-gpa-val">
                <span className="skeleton dash-skel-gpa" />
              </span>
              <span />
            </div>
          ))}
          <p className="hint">
            <span className="skeleton dash-skel-date" />
          </p>
        </div>
      ) : s ? (
        <>
          {row("overall", "Overall")}
          {row("major", "Major")}
          <p className="hint">Updated {shortDate(s.created_at)} · {(s.courses || []).length} courses</p>
        </>
      ) : (
        <p className="muted dash-empty-text">Add your courses once and your overall and major GPA live here.</p>
      )}
    </section>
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
          <p className="muted">Removes your account, every saved calculation, and your GPA. There's no undo.</p>
        </div>
        <Button variant="ghost" className="danger-btn" onClick={() => setOpen(true)}>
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

  // skeletons sized from last visit: same number of rows, and the chart's box if there was one
  const [expect] = useState(() => hint("savedCount", 3));
  useEffect(() => {
    if (list) remember("savedCount", list.length);
  }, [list]);

  const data = useMemo(() => {
    if (!list) return null;
    const sorted = [...list].sort((a, b) => (parseDate(b.created_at) || 0) - (parseDate(a.created_at) || 0) || b.id - a.id);
    const pct = sorted.filter((c) => !savedGrade(c).points && savedGrade(c).value != null);
    const avg = pct.length ? pct.reduce((s, c) => s + savedGrade(c).value, 0) / pct.length : null;
    return {
      recent: sorted.slice(0, 6),
      more: Math.max(0, sorted.length - 6),
      avg,
      trend: [...pct].reverse().map((c) => ({ grade: savedGrade(c).value, date: c.created_at, name: c.name })),
    };
  }, [list]);

  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  return (
    <div className="page container dash">
      <header className="page-head">
        <div>
          <h1 className="page-title">Report card</h1>
          <p className="page-sub">
            {user?.name ? `${user.name} · ` : ""}
            {today}
          </p>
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

      <div className="dash-grid">
        <section className="dash-block dash-classes paper bound" aria-labelledby="dash-classes">
          <div className="dash-block-head">
            <h2 id="dash-classes">Classes</h2>
            <Link to="/grades" className="dash-more" viewTransition>
              All saved
            </Link>
          </div>
          <table className="ledger dash-table">
            {/* fixed columns, so the skeleton and the real names lay out the same */}
            <colgroup>
              <col />
              <col className="dash-col-date" />
              <col className="dash-col-grade" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Class</th>
                <th scope="col" className="dash-col-date">
                  Saved
                </th>
                <th scope="col" className="num">
                  Grade
                </th>
              </tr>
            </thead>
            <tbody>
              {!data &&
                Array.from({ length: Math.min(Math.max(expect, 1), 6) }, (_, i) => i).map((i) => (
                  <tr key={i} aria-hidden>
                    <td>
                      <span className="skeleton dash-skel-name" />
                    </td>
                    <td className="dash-col-date">
                      <span className="skeleton dash-skel-date" />
                    </td>
                    <td className="num">
                      <span className="skeleton dash-skel-grade" />
                    </td>
                  </tr>
                ))}
              {data?.recent.map((c) => {
                const g = savedGrade(c);
                return (
                  <tr key={c.id}>
                    <th scope="row">
                      <Link to={`/grades/${c.id}`} className="dash-class course-tab" state={{ preview: c }} viewTransition>
                        {c.name}
                      </Link>
                    </th>
                    <td className="dash-col-date faint">{shortDate(c.created_at)}</td>
                    <td className="num dash-grade" data-tone={g.tone}>
                      {g.text}
                      <span className="dash-letter">{g.letter}</span>
                    </td>
                  </tr>
                );
              })}
              {data && data.recent.length === 0 && (
                <tr>
                  <td colSpan={3} className="dash-empty-row muted">
                    Nothing saved yet. Work out a class and hit Save, it shows up here.
                  </td>
                </tr>
              )}
            </tbody>
            {!data && expect > 0 && (
              <tfoot aria-hidden>
                <tr>
                  <th scope="row">
                    <span className="skeleton dash-skel-date" />
                  </th>
                  <td className="dash-col-date" />
                  <td className="num dash-avg">
                    <span className="skeleton dash-skel-avg" />
                  </td>
                </tr>
              </tfoot>
            )}
            {data && data.avg != null && (
              <tfoot>
                <tr>
                  <th scope="row">Average{data.more ? ` (of all ${list.length})` : ""}</th>
                  <td className="dash-col-date" />
                  <td className="num dash-avg">
                    <AnimatedNumber value={data.avg} decimals={1} suffix="%" />
                    <PenRing className="dash-avg-letter">{percentageToLetter(data.avg)}</PenRing>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </section>

        <div className="dash-side paper">
          <GpaBlock />

          <section className="dash-block" aria-labelledby="dash-trend">
            <div className="dash-block-head">
              <h2 id="dash-trend">Over time</h2>
            </div>
            {data && data.trend.length >= 2 ? (
              <TrendChart points={data.trend} />
            ) : !data && expect >= 2 ? (
              <div className="trend" aria-hidden>
                <span className="skeleton trend-skel" />
                <div className="trend-readout" />
              </div>
            ) : (
              <p className="muted dash-empty-text">
                {data ? "Save a couple of classes and the line shows up here." : "\u00a0"}
              </p>
            )}
          </section>
        </div>
      </div>

      <section className="dash-account" aria-labelledby="dash-account">
        <h2 id="dash-account" className="visually-hidden">
          Account
        </h2>
        <div className="dash-account-row">
          <div className="dash-account-id">
            <strong>{user?.name}</strong>
            <span className="faint">{user?.email}</span>
          </div>
          <Button variant="ghost" icon={LogOut} onClick={logout}>
            Log out
          </Button>
        </div>
        <DeleteAccount />
      </section>
    </div>
  );
}
