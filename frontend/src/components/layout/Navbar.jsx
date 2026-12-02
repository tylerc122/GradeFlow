import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { LayoutDashboard, LogOut, Menu, Moon, Sun, X, FolderClosed } from "lucide-react";
import { useAuth, wasSignedIn } from "../../state/auth";
import { useTheme } from "../../state/theme";
import Logo from "../ui/Logo";
import Button from "../ui/Button";
import useDismiss from "../ui/useDismiss";
import "./navbar.css";

function ThemeToggle() {
  const { isDark, toggle } = useTheme();
  const reduce = useReducedMotion();
  return (
    <button className="icon-btn" onClick={toggle} aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={isDark ? "sun" : "moon"}
          initial={{ opacity: 0, rotate: reduce ? 0 : -40, scale: reduce ? 1 : 0.8 }}
          animate={{ opacity: 1, rotate: 0, scale: 1 }}
          exit={{ opacity: 0, rotate: reduce ? 0 : 40, scale: reduce ? 1 : 0.8 }}
          transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
          style={{ display: "grid" }}
        >
          {isDark ? <Sun aria-hidden /> : <Moon aria-hidden />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

function initials(user) {
  const src = (user?.name || user?.email || "?").trim();
  return src.charAt(0).toUpperCase();
}

function AccountMenu({ user, logout }) {
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const menu = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, [btn, menu], close);
  const reduce = useReducedMotion();
  const loc = useLocation();
  const [path, setPath] = useState(loc.pathname);
  if (path !== loc.pathname) {
    setPath(loc.pathname);
    setOpen(false);
  }

  return (
    <div className="account">
      <button
        ref={btn}
        className="avatar"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account"
        onClick={() => setOpen((o) => !o)}
      >
        {initials(user)}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={menu}
            role="menu"
            className="menu account-menu"
            initial={{ opacity: 0, scale: reduce ? 1 : 0.96, y: reduce ? 0 : -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: reduce ? 1 : 0.97, transition: { duration: 0.12 } }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          >
            <div className="menu-label">
              {user.name && <div className="account-name">{user.name}</div>}
              <div>{user.email}</div>
            </div>
            <hr className="divider" style={{ margin: "4px 0" }} />
            <Link role="menuitem" className="menu-item" to="/dashboard">
              <LayoutDashboard aria-hidden /> Dashboard
            </Link>
            <Link role="menuitem" className="menu-item" to="/grades">
              <FolderClosed aria-hidden /> Saved grades
            </Link>
            <hr className="divider" style={{ margin: "4px 0" }} />
            <button role="menuitem" className="menu-item" onClick={logout}>
              <LogOut aria-hidden /> Log out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function Navbar() {
  const { user, loading, logout } = useAuth();
  const loc = useLocation();
  // Before /api/auth/me answers, hold the slot at the width it will most likely end up:
  // an avatar-sized gap if this browser was signed in last time, the log in buttons if not.
  const expectUser = loading && wasSignedIn();
  const [scrolled, setScrolled] = useState(false);
  const [sheet, setSheet] = useState(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const [path, setPath] = useState(loc.pathname);
  if (path !== loc.pathname) {
    setPath(loc.pathname);
    setSheet(false);
  }

  const links = [
    { to: "/calculator", label: "Calculator" },
    { to: "/gpa", label: "GPA" },
    ...(user ? [{ to: "/grades", label: "Saved" }, { to: "/dashboard", label: "Dashboard" }] : []),
    { to: "/about", label: "About" },
  ];

  return (
    <header className="nav" data-scrolled={scrolled || sheet}>
      <div className="nav-inner container">
        <Link to="/" className="nav-brand" aria-label="GradeFlow home" viewTransition>
          <Logo />
        </Link>

        <nav className="nav-links" aria-label="Main">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} className="nav-link" viewTransition>
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="nav-underline"
                      className="nav-underline"
                      transition={reduce ? { duration: 0 } : { type: "spring", duration: 0.38, bounce: 0 }}
                    />
                  )}
                  <span className="nav-link-text">{l.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="nav-right">
          <ThemeToggle />
          {user ? (
            <AccountMenu user={user} logout={logout} />
          ) : expectUser ? (
            <span className="avatar avatar-placeholder" aria-hidden />
          ) : (
            <div className="nav-auth" data-pending={loading || undefined}>
              <Button variant="ghost" size="sm" to="/login">
                Log in
              </Button>
              <Button variant="primary" size="sm" to="/register">
                Sign up
              </Button>
            </div>
          )}
          <button
            className="icon-btn nav-burger"
            aria-label={sheet ? "Close menu" : "Open menu"}
            aria-expanded={sheet}
            onClick={() => setSheet((s) => !s)}
          >
            {sheet ? <X aria-hidden /> : <Menu aria-hidden />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {sheet && (
          <motion.nav
            className="nav-sheet"
            aria-label="Mobile"
            initial={{ opacity: 0, y: reduce ? 0 : -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : -6, transition: { duration: 0.14 } }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
          >
            <div className="container nav-sheet-inner">
              {links.map((l) => (
                <NavLink key={l.to} to={l.to} className="nav-sheet-link" viewTransition>
                  {l.label}
                </NavLink>
              ))}
              <hr className="divider" />
              {user ? (
                <button className="nav-sheet-link" onClick={logout}>
                  Log out <span className="faint">{user.email}</span>
                </button>
              ) : (
                <div className="nav-sheet-auth">
                  <Button variant="secondary" to="/login">
                    Log in
                  </Button>
                  <Button variant="primary" to="/register">
                    Sign up
                  </Button>
                </div>
              )}
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
