import { motion, useReducedMotion } from "motion/react";
import { ArrowUpRight } from "lucide-react";
import Button from "../components/ui/Button";
import "./about.css";

const LINKS = [
  { label: "GitHub", href: "https://github.com/tylerc122" },
  { label: "LinkedIn", href: "https://www.linkedin.com/in/tyler-collo-345679276/" },
  { label: "Website", href: "https://www.tylercollo.com/" },
  { label: "Email", href: "mailto:tylercollo1@gmail.com" },
];

export default function About() {
  const reduce = useReducedMotion();
  const rise = (i) => ({
    initial: { opacity: 0, y: reduce ? 0 : 12 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.55, ease: [0.23, 1, 0.32, 1], delay: i * 0.07 },
  });

  return (
    <div className="page container about">
      <motion.p className="eyebrow" {...rise(0)}>
        About
      </motion.p>
      <motion.h1 className="about-title" {...rise(1)}>
        I got tired of doing my grade math by hand.
      </motion.h1>

      <div className="about-grid">
        <motion.div className="about-story" {...rise(2)}>
          <p>
            My university uses Blackboard, and I found myself constantly checking my grades, rechecking them, and checking
            them one more time, each time by hand. It was tedious and redundant, and I wanted a faster way.
          </p>
          <p>
            Then I noticed Blackboard always shows grades in the same structure. So why not build something that reads that
            format and does all the calculations for you? That's GradeFlow.
          </p>
          <p>
            The frontend is React and the backend is Python with FastAPI. Most of the parsing is plain pattern matching on
            Blackboard's layout, and the OpenAI API helps sort assignments whose names don't give their category away. Over
            time it picked up a GPA calculator (overall and major), what-if scenarios, and a dashboard that tracks your
            grades over the semester.
          </p>
          <p>I hope it saves you as much time as it saves me. If you have questions or ideas, reach out through any of the links here.</p>
          <Button variant="primary" to="/calculator">
            Try the calculator
          </Button>
        </motion.div>

        <motion.aside className="about-me" {...rise(3)}>
          <figure>
            <img src="/me.jpg" alt="Tyler with his sister at their mom's graduation" width={960} height={720} loading="lazy" decoding="async" />
            <figcaption className="faint">My sister and me at our mom's graduation, celebrating her doctorate.</figcaption>
          </figure>
          <h2>Tyler Collo</h2>
          <p className="muted">
            Computer Science student at GWU, currently working at{" "}
            <a className="link" href="https://www.capitalone.com/" target="_blank" rel="noopener noreferrer">
              Capital One
            </a>
            . I'm into game and web development and AI, and when I'm not coding I'm at the piano, playing video games, or
            reading.
          </p>
          <ul className="about-links">
            {LINKS.map((l) => (
              <li key={l.label}>
                <a href={l.href} target={l.href.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer">
                  {l.label}
                  <ArrowUpRight aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </motion.aside>
      </div>
    </div>
  );
}
