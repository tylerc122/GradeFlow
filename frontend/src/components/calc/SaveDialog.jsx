import { useId, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import Dialog from "../ui/Dialog";
import Button from "../ui/Button";
import { useAuth } from "../../state/auth";

/** Name a calculation and save it. Signed-out people get a nudge to log in (their work stays in this tab). */
export default function SaveDialog({ open, onClose, onSave, saving, title = "Save calculation", defaultName = "", cta = "Save" }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();

  if (!user) {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        title="Log in to save"
        description="Saving needs a free account. Your calculation stays right here in this tab while you log in."
        actions={
          <>
            <Button variant="ghost" onClick={onClose}>
              Not now
            </Button>
            <Button variant="secondary" onClick={() => nav("/register", { state: { from: loc.pathname } })}>
              Create account
            </Button>
            <Button variant="primary" onClick={() => nav("/login", { state: { from: loc.pathname } })}>
              Log in
            </Button>
          </>
        }
      />
    );
  }

  return (
    <Dialog open={open} onClose={onClose} title={title}>
      {open && <SaveForm defaultName={defaultName} onSave={onSave} onClose={onClose} saving={saving} cta={cta} />}
    </Dialog>
  );
}

function SaveForm({ defaultName, onSave, onClose, saving, cta }) {
  const id = useId();
  const [name, setName] = useState(defaultName);
  const [err, setErr] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setErr("Give it a name, like the course code.");
    try {
      await onSave(n);
    } catch (e2) {
      setErr(e2.message || "Couldn't save. Try again.");
    }
  };

  return (
      <form onSubmit={submit} className="dialog-form">
        <div className="field">
          <label className="label" htmlFor={id}>
            Name
          </label>
          <input
            id={id}
            className="input"
            value={name}
            maxLength={200}
            autoFocus
            placeholder="e.g. CSCI 2113 · Fall 2026"
            aria-invalid={!!err || undefined}
            onChange={(e) => setName(e.target.value)}
          />
          {err && <span className="error-text">{err}</span>}
        </div>
        <div className="dialog-form-actions">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            {cta}
          </Button>
        </div>
      </form>
  );
}
