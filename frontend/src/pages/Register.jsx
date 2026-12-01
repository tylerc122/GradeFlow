import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import AuthShell, { GoogleButton } from "../components/auth/AuthShell";
import PasswordInput from "../components/auth/PasswordInput";
import Button from "../components/ui/Button";
import { useAuth } from "../state/auth";
import { safeFrom } from "../lib/nav";

export default function Register() {
  const { register, googleLogin } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [f, setF] = useState({ name: "", email: "", password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);

  const short = f.password.length > 0 && f.password.length < 8;
  const mismatch = f.confirm.length > 0 && f.confirm !== f.password;

  const submit = async (e) => {
    e.preventDefault();
    setTried(true);
    setError("");
    if (!f.name.trim() || !f.email.trim()) return setError("Fill in your name and email.");
    if (f.password.length < 8) return setError("Use at least 8 characters for your password.");
    if (f.password !== f.confirm) return setError("The passwords don't match.");
    setBusy(true);
    try {
      await register(f.name.trim(), f.email.trim(), f.password);
      nav(safeFrom(loc.state?.from), { replace: true });
    } catch (err) {
      setError(err.message === "Email already registered" ? "There's already an account with that email. Log in instead?" : err.message);
    } finally {
      setBusy(false);
    }
  };

  const set = (k) => (v) => setF((s) => ({ ...s, [k]: typeof v === "string" ? v : v.target.value }));

  return (
    <AuthShell
      title="Create your account"
      sub="Free. Saves your calculations and your GPA."
      foot={
        <>
          Already have one?{" "}
          <Link to="/login" state={loc.state}>
            Log in
          </Link>
        </>
      }
    >
      <GoogleButton onClick={googleLogin}>Sign up with Google</GoogleButton>
      <div className="auth-or">or with email</div>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div className="field">
          <label className="label" htmlFor="reg-name">
            Name
          </label>
          <input id="reg-name" className="input" autoComplete="name" value={f.name} onChange={set("name")} maxLength={100} required autoFocus />
        </div>
        <div className="field">
          <label className="label" htmlFor="reg-email">
            Email
          </label>
          <input id="reg-email" className="input" type="email" autoComplete="email" value={f.email} onChange={set("email")} maxLength={254} required />
        </div>
        <div className="field">
          <label className="label" htmlFor="reg-pw">
            Password
          </label>
          <PasswordInput id="reg-pw" value={f.password} onChange={set("password")} autoComplete="new-password" invalid={tried && short} describedBy="reg-pw-hint" />
          <span id="reg-pw-hint" className={short ? "error-text" : "hint"}>
            At least 8 characters
          </span>
        </div>
        <div className="field">
          <label className="label" htmlFor="reg-confirm">
            Confirm password
          </label>
          <PasswordInput id="reg-confirm" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" invalid={mismatch} />
          {mismatch && <span className="error-text">Doesn't match yet</span>}
        </div>
        {error && (
          <p className="callout callout-bad" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" loading={busy}>
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}
