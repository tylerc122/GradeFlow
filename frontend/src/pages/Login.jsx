import { useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import AuthShell, { GoogleButton } from "../components/auth/AuthShell";
import PasswordInput from "../components/auth/PasswordInput";
import Button from "../components/ui/Button";
import { useAuth } from "../state/auth";
import { safeFrom } from "../lib/nav";


export default function Login() {
  const { login, googleLogin } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    params.get("error") === "google_auth_failed" ? "Google sign-in didn't go through. Try again, or use your email." : ""
  );

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await login(email.trim(), password);
      nav(safeFrom(loc.state?.from), { replace: true });
    } catch (err) {
      setError(
        err.data?.code === "google_only"
          ? "This account signs in with Google. Use Continue with Google above."
          : err.status === 401
            ? "That email and password don't match an account."
            : err.message
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      sub="Log in to see your saved grades."
      foot={
        <>
          New here?{" "}
          <Link to="/register" state={loc.state}>
            Create an account
          </Link>
        </>
      }
    >
      <GoogleButton onClick={googleLogin} />
      <div className="auth-or">or with email</div>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div className="field">
          <label className="label" htmlFor="login-email">
            Email
          </label>
          <input
            id="login-email"
            className="input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={254}
            required
            autoFocus
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="login-pw">
            Password
          </label>
          <PasswordInput id="login-pw" value={password} onChange={setPassword} autoComplete="current-password" />
        </div>
        {error && (
          <p className="callout callout-bad" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!email || !password}>
          Log in
        </Button>
      </form>
    </AuthShell>
  );
}
