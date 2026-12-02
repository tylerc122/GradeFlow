import { motion, useReducedMotion } from "motion/react";

/**
 * The red-pen circle a teacher draws around the grade. It draws itself in when the letter
 * changes (keyed on the letter), so the moment your grade crosses a line is marked once,
 * not on every keystroke. Reduced motion: it's just there.
 */
export default function PenRing({ children, className = "" }) {
  const reduce = useReducedMotion();
  const k = String(children);
  return (
    <span className={`pen-ring ${className}`}>
      <span className="pen-ring-text">{children}</span>
      <svg viewBox="0 0 100 64" preserveAspectRatio="none" aria-hidden focusable="false">
        <motion.path
          key={k}
          d="M60 7 C 28 3, 5 15, 5 33 C 5 52, 34 60, 62 57 C 86 54, 97 41, 94 25 C 91 11, 70 4, 41 9"
          initial={{ pathLength: reduce ? 1 : 0, opacity: reduce ? 0 : 1 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ pathLength: { duration: 0.5, ease: [0.65, 0, 0.35, 1] }, opacity: { duration: 0.2 } }}
        />
      </svg>
    </span>
  );
}
