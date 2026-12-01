import { motion } from "motion/react";
import { Check } from "lucide-react";

/** Step indicator. Done steps are clickable to jump back; the bar under it fills as you go. */
export default function Stepper({ steps, current, onJump, skipped = [] }) {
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
                <span className="stepper-dot tnum" aria-hidden>
                  {state === "done" && !isSkipped ? <Check /> : i + 1}
                </span>
                <span className="stepper-label">{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="stepper-track" aria-hidden>
        <motion.div
          className="stepper-fill"
          initial={false}
          animate={{ scaleX: steps.length > 1 ? current / (steps.length - 1) : 1 }}
          transition={{ duration: 0.5, ease: [0.77, 0, 0.175, 1] }}
        />
      </div>
    </nav>
  );
}
