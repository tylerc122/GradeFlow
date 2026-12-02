import Button from "../components/ui/Button";
import PenRing from "../components/ui/PenRing";

export default function NotFound() {
  return (
    <div className="page container not-found">
      <h1 className="page-title">
        <PenRing className="nf-ring">404</PenRing> Nothing here.
      </h1>
      <p className="page-sub">The link might be old, or the calculation got deleted. Either way it doesn't count toward your grade.</p>
      <div className="nf-actions">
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
