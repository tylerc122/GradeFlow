import { useEffect, useId, useMemo, useState } from "react";
import { animate, motion, useReducedMotion } from "motion/react";
import { ArrowRight, ChevronDown, ClipboardPaste, FolderClosed, GraduationCap, Shuffle } from "lucide-react";
import Button from "../components/ui/Button";
import AnimatedNumber from "../components/ui/AnimatedNumber";
import { percentageToLetter } from "../lib/grades";
import { useAuth } from "../state/auth";
import "./home.css";

const ease = [0.23, 1, 0.32, 1];

/** Staggered entrance for the hero: one orchestrated reveal on first load. */
const rise = (reduce, i = 0) => ({
  initial: { opacity: 0, y: reduce ? 0 : 14, filter: reduce ? "none" : "blur(4px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  transition: { duration: 0.7, ease, delay: 0.06 + i * 0.07 },
});

const DEMO = [
  { name: "Homework", weight: 25, grade: 92.5 },
  { name: "Quizzes", weight: 15, grade: 82.5 },
  { name: "Midterm", weight: 25, grade: 82 },
];
const FINAL_WEIGHT = 35;

function HeroDemo() {
  const reduce = useReducedMotion();
  const id = useId();
  const [finalScore, setFinalScore] = useState(reduce ? 84 : 62);
  const [touched, setTouched] = useState(false);

  // Once, on load: glide the final-exam slider up so you see the grade respond.
  useEffect(() => {
    if (reduce || touched) return;
    const c = animate(62, 84, {
      duration: 1.4,
      delay: 0.9,
      ease: [0.77, 0, 0.175, 1],
      onUpdate: (v) => setFinalScore(Math.round(v)),
    });
    return () => c.stop();
  }, [reduce, touched]);

  const overall = useMemo(
    () => DEMO.reduce((s, c) => s + (c.grade * c.weight) / 100, 0) + (finalScore * FINAL_WEIGHT) / 100,
    [finalScore]
  );
  const letter = percentageToLetter(overall);

  return (
    <motion.div className="demo-wrap" {...rise(reduce, 4)}>
      <div className="demo-sheet" aria-hidden />
      <div className="demo panel" role="group" aria-label="Example grade calculation">
      <div className="demo-head">
        <div>
          <div className="demo-course">CSCI 2113</div>
          <div className="faint demo-sub">Software Engineering · Fall 2026</div>
        </div>
        <span className="badge badge-accent">What-if</span>
      </div>

      <div className="demo-overall">
        <AnimatedNumber value={overall} decimals={1} suffix="%" className="demo-number" duration={0.35} />
        <motion.span key={letter} className="demo-letter" initial={{ opacity: 0, y: reduce ? 0 : 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease }}>
          {letter}
        </motion.span>
      </div>

      <ul className="demo-rows">
        {DEMO.map((c) => (
          <li key={c.name}>
            <span>{c.name}</span>
            <span className="faint tnum">{c.weight}%</span>
            <span className="demo-bar" aria-hidden>
              <span style={{ transform: `scaleX(${c.grade / 100})` }} />
            </span>
            <span className="tnum demo-val">{c.grade.toFixed(1)}%</span>
          </li>
        ))}
        <li className="demo-final">
          <label htmlFor={id}>Final exam</label>
          <span className="faint tnum">{FINAL_WEIGHT}%</span>
          <input
            id={id}
            type="range"
            min={0}
            max={100}
            value={finalScore}
            onChange={(e) => {
              setTouched(true);
              setFinalScore(Number(e.target.value));
            }}
            className="demo-range"
            style={{ "--fill": `${finalScore}%` }}
          />
          <span className="tnum demo-val">{finalScore}%</span>
        </li>
      </ul>
      <p className="demo-foot faint">Drag the final and watch the grade move.</p>
      </div>
    </motion.div>
  );
}

const STEPS = [
  {
    n: "01",
    title: "Set up your syllabus",
    body: "Add the categories from your syllabus and how much each one counts. Homework 25%, exams 50%, whatever your professor decided.",
  },
  {
    n: "02",
    title: "Paste your grades",
    body: "On Blackboard's Grades page, select all, copy, paste. GradeFlow reads every assignment, score, and what's still upcoming.",
  },
  {
    n: "03",
    title: "Sort, then see where you stand",
    body: "Most assignments land in the right category on their own. Drag the rest, and you get your real weighted grade.",
  },
];

const FEATURES = [
  {
    icon: Shuffle,
    title: "What-if mode",
    body: "Type a score you're hoping for on the final, or add assignments that don't exist yet, and see your grade before it happens. Flip it off and you're back to the real number.",
  },
  {
    icon: GraduationCap,
    title: "GPA, overall and major",
    body: "List your courses and credits once. Mark the ones that count toward your major and you get both GPAs side by side.",
  },
  {
    icon: FolderClosed,
    title: "Saved for later",
    body: "Make a free account to keep every class's calculation, pick it back up mid-semester, and watch your grades over time on a dashboard.",
  },
];

const FAQ = [
  {
    q: "Is my grade data private?",
    a: "Without an account, everything stays in your browser tab and is gone when you close it. Pasted grades go to the server only to be read (assignment names may be sent to OpenAI to help sort the tricky ones), and nothing is kept unless you save it. If you make an account, the calculations you choose to save are stored and only visible to you. You can delete your account, and everything in it, from your dashboard any time.",
  },
  {
    q: "My school doesn't use Blackboard. Can I still use it?",
    a: "Yes. Paste import only understands Blackboard's format for now, but manual mode lets you type a grade for each category (as a percentage or a letter) and still gives you your weighted overall grade.",
  },
  {
    q: "How do I copy my grades from Blackboard?",
    a: "Open your course's Grades page, press Ctrl+A (⌘A on a Mac) to select everything, copy it, and paste it into the calculator. Extra text around the grades is fine, GradeFlow skips it.",
  },
  {
    q: "What about assignments that aren't graded yet?",
    a: "Upcoming work doesn't count against you. In what-if mode you can give it a score to see the effect, and the calculator tells you the average you'd need on everything left to hit a target grade.",
  },
  {
    q: "Does it cost anything?",
    a: "No. It's a free tool a student built for other students.",
  },
];

function FaqItem({ q, a }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="faq-item" data-open={open}>
      <h3>
        <button aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          {q}
          <ChevronDown aria-hidden className="faq-chev" />
        </button>
      </h3>
      <div className="faq-panel" id={id} role="region">
        <div>
          <p>{a}</p>
        </div>
      </div>
    </div>
  );
}

/** Reveal a section once as it scrolls into view. */
function Reveal({ children, className, delay = 0, as = "div" }) {
  const reduce = useReducedMotion();
  const C = motion[as];
  return (
    <C
      className={className}
      initial={{ opacity: 0, y: reduce ? 0 : 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "0px 0px -12% 0px" }}
      transition={{ duration: 0.6, ease, delay }}
    >
      {children}
    </C>
  );
}

export default function Home() {
  const reduce = useReducedMotion();
  const { user } = useAuth();

  return (
    <div className="home">
      <section className="hero container">
        <div className="hero-copy">
          <motion.p className="hero-kicker" {...rise(reduce, 0)}>
            <span className="hero-dot" aria-hidden /> Free grade calculator for Blackboard
          </motion.p>
          <motion.h1 className="hero-title" {...rise(reduce, 1)}>
            Know your grade <br className="hero-br" />
            before the <span className="mark">final</span> does.
          </motion.h1>
          <motion.p className="hero-sub" {...rise(reduce, 2)}>
            Paste your grades, sort them into your syllabus categories, and see your real weighted grade, plus exactly
            what you need on what's left.
          </motion.p>
          <motion.div className="hero-cta" {...rise(reduce, 3)}>
            <Button variant="primary" size="lg" to="/calculator" iconRight={ArrowRight}>
              Calculate my grade
            </Button>
            <Button variant="ghost" size="lg" to={user ? "/dashboard" : "/gpa"}>
              {user ? "Go to dashboard" : "GPA calculator"}
            </Button>
          </motion.div>
        </div>
        <HeroDemo />
      </section>

      <section className="how container" aria-labelledby="how-title">
        <Reveal className="section-head">
          <p className="eyebrow">How it works</p>
          <h2 id="how-title" className="section-title">
            Three steps, about a minute.
          </h2>
        </Reveal>
        <ol className="how-steps">
          {STEPS.map((s, i) => (
            <Reveal as="li" key={s.n} delay={i * 0.06} className="how-step">
              <span className="how-n tnum">{s.n}</span>
              <h3>{s.title}</h3>
              <p className="muted">{s.body}</p>
            </Reveal>
          ))}
        </ol>
        <Reveal className="paste-viz" delay={0.1}>
          <div className="paste-raw" aria-hidden>
            <div className="paste-label">
              <ClipboardPaste aria-hidden /> What you paste
            </div>
            <pre>{`Quiz 2
Test
Sep 24, 2026 2:00 PM
Graded
15
/20
Homework 4: Recursion
Due: Dec 4, 2026 11:59 PM
Upcoming
-
/10`}</pre>
          </div>
          <ArrowRight className="paste-arrow" aria-hidden />
          <div className="paste-parsed" aria-hidden>
            <div className="paste-label">What you get</div>
            <div className="paste-row">
              <span>Quiz 2</span>
              <span className="badge">Quizzes</span>
              <span className="tnum">15 / 20</span>
            </div>
            <div className="paste-row">
              <span>Homework 4: Recursion</span>
              <span className="badge">Homework</span>
              <span className="faint">Upcoming</span>
            </div>
          </div>
        </Reveal>
      </section>

      <section className="features container" aria-labelledby="features-title">
        <Reveal className="section-head">
          <p className="eyebrow">Beyond the number</p>
          <h2 id="features-title" className="section-title">
            Plan the rest of the semester, not just check it.
          </h2>
        </Reveal>
        <div className="feature-list">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={i * 0.06} className="feature">
              <f.icon aria-hidden className="feature-icon" />
              <h3>{f.title}</h3>
              <p className="muted">{f.body}</p>
            </Reveal>
          ))}
        </div>
      </section>

      <section className="faq container" aria-labelledby="faq-title">
        <Reveal className="faq-head">
          <h2 id="faq-title" className="section-title">
            Questions
          </h2>
          <p className="muted">
            Something else? <a className="link" href="mailto:tylercollo1@gmail.com">Email me</a>.
          </p>
        </Reveal>
        <div className="faq-list">
          {FAQ.map((f) => (
            <FaqItem key={f.q} {...f} />
          ))}
        </div>
      </section>

      <section className="cta container">
        <Reveal className="cta-inner">
          <h2 className="section-title">Finals are coming. Find out where you stand.</h2>
          <Button variant="accent" size="lg" to="/calculator" iconRight={ArrowRight}>
            Open the calculator
          </Button>
        </Reveal>
      </section>
    </div>
  );
}
