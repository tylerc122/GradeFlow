import Button from "../components/ui/Button";

export default function NotFound() {
  return (
    <div className="page container not-found">
      <p className="eyebrow">404</p>
      <h1 className="page-title">This page doesn't exist.</h1>
      <p className="page-sub">The link might be old, or the calculation was deleted.</p>
      <div style={{ display: "flex", gap: 8, marginTop: 24 }}>
        <Button variant="primary" to="/">
          Go home
        </Button>
        <Button variant="ghost" to="/calculator">
          Open the calculator
        </Button>
      </div>
    </div>
  );
}
