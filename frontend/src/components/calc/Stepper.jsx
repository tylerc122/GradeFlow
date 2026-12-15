import { Check } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

/**
 * The four steps as a row of tabs on a rule, like the section tabs of a record book.
 * Done steps are links back; the ink underline slides to wherever you are, so moving
 * between steps reads as one strip of paper, not four pages.
 */
export default function Stepper({ steps, current, onJump, skipped = [] }) {
  const reduce = useReducedMotion();
  return (
    <nav className="stepper" aria-label="Progress">
      <ol>
        {steps.map((label, i) => {
          const state = i < current ? "done" : i === current ? "current" : "todo";
          const isSkipped = skipped.includes(i);
          const canJump = state === "done" && !isSkipped && onJump;
          return (
            <li key={label} data-state={isSkipped ? "skipped" : state}>
              <button
                type="button"
                disabled={!canJump}
                onClick={() => canJump && onJump(i)}
                aria-current={state === "current" ? "step" : undefined}
              >
                <span className="stepper-n tnum" aria-hidden>
                  {canJump ? <Check size={15} strokeWidth={3} /> : i + 1}
                </span>
                <span className="stepper-label">{label}</span>
                {isSkipped && <span className="visually-hidden"> (skipped)</span>}
              </button>
              {state === "current" && (
                <motion.span
                  layoutId="stepper-underline"
                  className="stepper-underline"
                  transition={reduce ? { duration: 0 } : { type: "spring", duration: 0.42, bounce: 0 }}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
