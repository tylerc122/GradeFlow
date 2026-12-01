import { useEffect, useId, useRef } from "react";

/**
 * Native <dialog> (real focus trap, Esc, top layer) with a CSS enter/exit.
 * Keep dialogs for confirmations and short forms; everything else stays inline.
 */
export default function Dialog({ open, onClose, title, description, children, actions, width, labelledBy }) {
  const ref = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onCancel = (e) => {
      e.preventDefault();
      onClose?.();
    };
    d.addEventListener("cancel", onCancel);
    return () => d.removeEventListener("cancel", onCancel);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={labelledBy || titleId}
      style={width ? { width: `min(${width}px, calc(100vw - 32px))` } : undefined}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
    >
      <div className="dialog-body">
        {title && (
          <h2 id={titleId} className="dialog-title">
            {title}
          </h2>
        )}
        {description && <p className="dialog-desc">{description}</p>}
        {children}
      </div>
      {actions && <div className="dialog-actions">{actions}</div>}
    </dialog>
  );
}
