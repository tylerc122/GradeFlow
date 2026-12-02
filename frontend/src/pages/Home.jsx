import { useId, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import Button from "../components/ui/Button";
import AnimatedNumber from "../components/ui/AnimatedNumber";
import PenRing from "../components/ui/PenRing";
import { LETTER_GRADES, percentageToLetter } from "../lib/grades";
import { SAMPLE } from "../lib/sample";
import { validateCategories } from "../lib/grades";
import { useCalc } from "../state/calculator";
import { useAuth } from "../state/auth";
import "./home.css";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/* A real-looking course, worked out live. Every average is editable. */
const COURSE = [
  { id: "hw", name: "Homework", weight: 20, avg: "92.5" },
  { id: "qz", name: "Quizzes", weight: 15, avg: "82.5" },
  { id: "lab", name: "Labs", weight: 10, avg: "90" },
  { id: "mid", name: "Midterm", weight: 20, avg: "82" },
];
const FINAL_WEIGHT = 35;
const TARGETS = ["A", "A-", "B+", "B", "B-"];
const num = (v) => (v === "" || v == null ? null : Number.isFinite(parseFloat(v)) ? parseFloat(v) : null);

function Worksheet() {
  const [avgs, setAvgs] = useState(() => Object.fromEntries(COURSE.map((c) => [c.id, c.avg])));
  const [finalScore, setFinalScore] = useState("");
  const [target, setTarget] = useState("A-");
  const ids = useId();

  const math = useMemo(() => {
    let points = 0;
    let weight = 0;
    for (const c of COURSE) {
      const a = num(avgs[c.id]);
      if (a == null) continue;
      points += (a * c.weight) / 100;
      weight += c.weight;
    }
    const soFar = weight ? (points / weight) * 100 : null;
    const f = num(finalScore);
    const overall = f == null ? null : points + (f * FINAL_WEIGHT) / 100;
    const allWeight = weight + FINAL_WEIGHT;
    const goal = LETTER_GRADES[target].minPercent;
    // the final is the only thing left: what average on it lands you on the goal
    const needed = ((goal * allWeight) / 100 - points) / (FINAL_WEIGHT / 100);
    return { points, weight, soFar, overall: overall == null ? null : (overall / allWeight) * 100, needed };
  }, [avgs, finalScore, target]);

  const shown = math.overall ?? math.soFar;
  const letter = percentageToLetter(shown);

  const setAvg = (id, v) => /^\d{0,3}(\.\d{0,2})?$/.test(v) && setAvgs((s) => ({ ...s, [id]: v }));

  return (
    <section className="sheet" aria-labelledby={`${ids}-t`}>
      <header className="sheet-head">
        <div>
          <h2 id={`${ids}-t`} className="sheet-course">
            CSCI 2113 <span>Software Engineering</span>
          </h2>
          <p className="sheet-note">A sample class. Change any average, or type what you think you'll get on the final.</p>
        </div>
        <div className="sheet-grade" aria-live="polite">
          <span className="sheet-grade-label">{math.overall != null ? `With ${num(finalScore)} on the final` : "So far"}</span>
          <span className="sheet-grade-row">
            <AnimatedNumber value={shown} decimals={1} className="sheet-grade-num" />
            {letter && <PenRing className="sheet-grade-letter">{letter}</PenRing>}
          </span>
        </div>
      </header>

      <table className="ledger sheet-table">
        {/* fixed columns: a number that gets a digit longer can't re-flow the table */}
        <colgroup>
          <col />
          <col className="sheet-col-w" />
          <col className="sheet-col-avg" />
          <col className="sheet-col-pts" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col" className="num">
              Weight
            </th>
            <th scope="col" className="num">
              Your average
            </th>
            <th scope="col" className="num">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {COURSE.map((c) => {
            const a = num(avgs[c.id]);
            return (
              <tr key={c.id}>
                <th scope="row">
                  <label htmlFor={`${ids}-${c.id}`}>{c.name}</label>
                </th>
                <td className="num faint">{c.weight}%</td>
                <td className="num sheet-cell">
                  <input
                    id={`${ids}-${c.id}`}
                    className="cell-input"
                    inputMode="decimal"
                    value={avgs[c.id]}
                    onChange={(e) => setAvg(c.id, e.target.value)}
                  />
                </td>
                <td className="num">{a == null ? <span className="faint">–</span> : ((a * c.weight) / 100).toFixed(2)}</td>
              </tr>
            );
          })}
          <tr className="sheet-final">
            <th scope="row">
              <label htmlFor={`${ids}-final`}>Final exam</label>
            </th>
            <td className="num faint">{FINAL_WEIGHT}%</td>
            <td className="num sheet-cell">
              <input
                id={`${ids}-final`}
                className="cell-input sheet-final-input"
                inputMode="decimal"
                placeholder="?"
                value={finalScore}
                onChange={(e) => /^\d{0,3}(\.\d{0,2})?$/.test(e.target.value) && setFinalScore(e.target.value)}
              />
            </td>
            <td className="num">
              {num(finalScore) == null ? <span className="faint">–</span> : ((num(finalScore) * FINAL_WEIGHT) / 100).toFixed(2)}
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <td className="num">{math.weight + (num(finalScore) == null ? 0 : FINAL_WEIGHT)}%</td>
            <td />
            <td className="num">
              {(math.points + (num(finalScore) == null ? 0 : (num(finalScore) * FINAL_WEIGHT) / 100)).toFixed(2)}
            </td>
          </tr>
        </tfoot>
      </table>

      <div className="sheet-need">
        <div className="sheet-need-q" role="group" aria-label="Target grade">
          <span>To finish with</span>
          <span className="sheet-targets">
            {TARGETS.map((l) => (
              <button key={l} type="button" className="target" aria-pressed={target === l} onClick={() => setTarget(l)}>
                {l}
              </button>
            ))}
          </span>
        </div>
        <p className="sheet-need-a" aria-live="polite">
          {math.needed > 100 ? (
            <>
              you'd need <AnimatedNumber value={math.needed} decimals={1} className="sheet-need-num" /> on the final.{" "}
              <span className="pen-text">Not happening without a curve.</span>
            </>
          ) : math.needed <= 0 ? (
            <>
              you could skip the final. <span className="faint">(Don't.)</span>
            </>
          ) : (
            <>
              you need <AnimatedNumber value={math.needed} decimals={1} className="sheet-need-num" /> on the final.
            </>
          )}
        </p>
      </div>
    </section>
  );
}

function StartYours() {
  const calc = useCalc();
  const nav = useNavigate();
  const id = useId();
  const [text, setText] = useState(() => calc.state.rawGradeData || "");
  const lines = text ? text.split("\n").filter((l) => l.trim()).length : 0;
  const hasDraft = calc.step > 0 || calc.state.categories.length > 0;

  const go = (mode) => {
    calc.patch(mode === "manual" ? { mode: "manual" } : { mode: "blackboard", rawGradeData: text });
    const ready = validateCategories(calc.state.categories).ok;
    calc.setStep(ready ? 1 : 0);
    nav("/calculator");
  };

  return (
    <section className="start" aria-labelledby={`${id}-t`}>
      <h2 id={`${id}-t`} className="start-title">
        Now yours
      </h2>
      <p className="start-how">
        Open the class's <strong>Grades</strong> page on Blackboard, press <kbd className="kbd">{isMac ? "⌘" : "Ctrl"}</kbd>{" "}
        <kbd className="kbd">A</kbd>, copy, and paste the lot here. The junk around the grades gets ignored.
      </p>
      <label htmlFor={id} className="visually-hidden">
        Your pasted Blackboard grades
      </label>
      <textarea
        id={id}
        className="textarea start-paste"
        placeholder="Paste your Grades page here"
        spellCheck={false}
        value={text}
        maxLength={50000}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="start-meta">
        <span className="hint tnum">{lines ? `${lines} lines` : "Nothing pasted yet"}</span>
        <button type="button" className="text-btn" onClick={() => setText(lines ? "" : SAMPLE)}>
          {lines ? "Clear" : "Use sample grades"}
        </button>
      </div>
      <div className="start-actions">
        <Button variant="primary" onClick={() => go("paste")} disabled={!lines}>
          Work out my grade
        </Button>
        <button type="button" className="text-btn start-manual" onClick={() => go("manual")}>
          No Blackboard? Type them in
        </button>
      </div>
      {hasDraft && (
        <p className="hint start-resume">
          You have one in progress. <Link to="/calculator" className="link">Pick it back up</Link>
        </p>
      )}
    </section>
  );
}

const NOTES = [
  {
    t: "Where your paste goes",
    d: (
      <>
        To the server, once, to be read. Assignment names may go to OpenAI when a name doesn't give its category away.
        Nothing's kept unless you save it, and without an account everything lives in this tab and is gone when you
        close it.
      </>
    ),
  },
  {
    t: "Not on Blackboard",
    d: <>Paste import only reads Blackboard. Type one grade per category instead (a percentage or a letter) and you still get the weighted total.</>,
  },
  {
    t: "What-if",
    d: <>Try a score you haven't gotten yet, add an assignment that doesn't exist, or hide the quiz you'd rather forget. Turn it off and you're back to the real number.</>,
  },
  {
    t: "GPA",
    d: (
      <>
        Courses, credits, letter grades. Tick the ones in your major and you get both GPAs.{" "}
        <Link to="/gpa" className="link">
          GPA calculator
        </Link>
      </>
    ),
  },
  {
    t: "Saving",
    d: <>A free account keeps each class, so you can come back after the next exam and see how the semester's going.</>,
  },
  { t: "Cost", d: <>Nothing. A student made it after doing this math by hand one too many times.</> },
];

export default function Home() {
  const { user } = useAuth();
  return (
    <div className="home container">
      <section className="lede">
        <h1 className="lede-title">What do you need on the final?</h1>
        <p className="lede-sub">
          Paste your grades from Blackboard, tell it how your syllabus weights things, and it does the same math your
          professor will at the end of the semester. Here's one already worked out.
        </p>
      </section>

      <div className="home-work">
        <Worksheet />
        <StartYours />
      </div>

      <section className="notes" aria-labelledby="notes-title">
        <h2 id="notes-title" className="notes-title">
          The fine print
        </h2>
        <dl className="notes-list">
          {NOTES.map((n) => (
            <div key={n.t} className="note">
              <dt>{n.t}</dt>
              <dd>{n.d}</dd>
            </div>
          ))}
        </dl>
        <p className="notes-more faint">
          {user ? (
            <>
              Your saved classes are on <Link to="/dashboard" className="link">your dashboard</Link>.{" "}
            </>
          ) : null}
          Something else? <a className="link" href="mailto:tylercollo1@gmail.com">Email Tyler</a>.
        </p>
      </section>
    </div>
  );
}
