import { useEffect, useRef } from "react";
import { animate, useReducedMotion } from "motion/react";

/**
 * A number that glides to its new value instead of snapping, so you can see a grade
 * move when you change a what-if score. Writes textContent directly (no re-render per frame).
 */
export default function AnimatedNumber({ value, decimals = 1, suffix = "", fallback = "–", className, duration = 0.6 }) {
  const ref = useRef(null);
  const from = useRef(null);
  const reduce = useReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value == null || !Number.isFinite(value)) {
      el.textContent = fallback;
      from.current = null;
      return;
    }
    const fmt = (v) => `${v.toFixed(decimals)}${suffix}`;
    if (reduce || from.current == null) {
      el.textContent = fmt(value);
      from.current = value;
      return;
    }
    const controls = animate(from.current, value, {
      duration,
      ease: [0.23, 1, 0.32, 1],
      onUpdate: (v) => {
        el.textContent = fmt(v);
        from.current = v;
      },
    });
    return () => controls.stop();
  }, [value, decimals, suffix, fallback, reduce, duration]);

  return <span ref={ref} className={className ? `tnum ${className}` : "tnum"} />;
}
