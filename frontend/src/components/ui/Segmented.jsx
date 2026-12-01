import { useId } from "react";
import { motion } from "motion/react";

/** A pill toggle; the thumb slides between options (shared layout animation). */
export default function Segmented({ value, onChange, options, label, size }) {
  const id = useId();
  return (
    <div className="segmented" role="group" aria-label={label} data-size={size}>
      {options.map((o) => {
        const active = o.value === value;
        const Icon = o.icon;
        return (
          <button key={o.value} type="button" aria-pressed={active} onClick={() => onChange(o.value)}>
            {active && (
              <motion.span
                layoutId={`seg-${id}`}
                className="segmented-thumb"
                transition={{ type: "spring", duration: 0.35, bounce: 0.12 }}
              />
            )}
            {Icon && <Icon aria-hidden />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
