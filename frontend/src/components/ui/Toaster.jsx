import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, CircleAlert, Info, X } from "lucide-react";
import { useToastState } from "../../state/toast";
import "./toaster.css";

const ICON = { good: Check, bad: CircleAlert, neutral: Info };

export default function Toaster() {
  const { toasts, dismiss } = useToastState();
  const reduce = useReducedMotion();
  return (
    <div className="toaster" role="region" aria-label="Notifications">
      <ol aria-live="polite">
        <AnimatePresence initial={false}>
          {toasts.map((t) => {
            const Icon = ICON[t.tone] || Info;
            return (
              <motion.li
                key={t.id}
                layout={!reduce}
                className={`toast toast-${t.tone}`}
                initial={{ opacity: 0, y: reduce ? 0 : 16, scale: reduce ? 1 : 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: reduce ? 0 : 8, scale: reduce ? 1 : 0.98, transition: { duration: 0.15 } }}
                transition={{ type: "spring", duration: 0.4, bounce: 0 }}
              >
                <Icon className="toast-icon" aria-hidden />
                <span className="toast-msg">{t.message}</span>
                {t.action && (
                  <button
                    className="toast-action"
                    onClick={() => {
                      t.action.onClick();
                      dismiss(t.id);
                    }}
                  >
                    {t.action.label}
                  </button>
                )}
                <button className="toast-close" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
                  <X aria-hidden />
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ol>
    </div>
  );
}
