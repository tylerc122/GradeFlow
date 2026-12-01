import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

const ToastContext = createContext(null);
let nextId = 1;

/**
 * toast("Saved", { tone: "good", action: { label: "View", onClick } , duration })
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const dismiss = useCallback((id) => {
    setToasts((t) => t.filter((x) => x.id !== id));
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);

  const toast = useCallback(
    (message, opts = {}) => {
      const id = nextId++;
      const item = { id, message, tone: opts.tone || "neutral", action: opts.action || null };
      setToasts((t) => [...t.slice(-2), item]);
      const duration = opts.duration ?? (opts.action ? 6000 : 3800);
      timers.current.set(id, setTimeout(() => dismiss(id), duration));
      return id;
    },
    [dismiss]
  );

  const value = useMemo(() => ({ toast, dismiss, toasts }), [toast, dismiss, toasts]);
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

export const useToast = () => useContext(ToastContext).toast;
export const useToastState = () => useContext(ToastContext);
