import { motion, useReducedMotion } from "motion/react";
import { GOOGLE_LOGIN_ACTION } from "../../lib/api";
import { tz, useAuth } from "../../state/auth";
import { LogoMark } from "../ui/Logo";
import "./auth.css";

/**
 * A real form POST (not a fetch, not a link): the backend answers 303 to Google, and its CSRF
 * Origin check only lets our own pages start the flow. Someone already signed in never sees it;
 * the backend won't swap accounts mid-session.
 */
export function GoogleButton({ children = "Continue with Google" }) {
  const { user } = useAuth();
  if (user) return null;
  return (
    <form method="post" action={GOOGLE_LOGIN_ACTION} className="google-form">
      <input type="hidden" name="timezone" value={tz()} />
    <button type="submit" className="btn btn-secondary btn-lg google-btn">
      <svg viewBox="0 0 24 24" aria-hidden width="18" height="18">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.24 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.96 10.96 0 0 0 12 1a11 11 0 0 0-9.82 6.05l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
      </svg>
      {children}
    </button>
    </form>
  );
}

export default function AuthShell({ title, sub, children, foot }) {
  const reduce = useReducedMotion();
  return (
    <div className="auth">
      <motion.div
        className="auth-card paper bound"
        initial={{ opacity: 0, y: reduce ? 0 : 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
      >
        <LogoMark size={46} />
        <h1 className="auth-title">{title}</h1>
        {sub && <p className="auth-sub">{sub}</p>}
        {children}
      </motion.div>
      {foot && <p className="auth-foot">{foot}</p>}
    </div>
  );
}
