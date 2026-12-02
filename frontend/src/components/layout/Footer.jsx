import { Link } from "react-router";
import "./footer.css";

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-inner">
        <p>
          GradeFlow, made by{" "}
          <Link to="/about" className="footer-link" viewTransition>
            Tyler Collo
          </Link>{" "}
          at GW.
        </p>
        <nav className="footer-links" aria-label="Footer">
          <Link to="/calculator" className="footer-link" viewTransition>
            Calculator
          </Link>
          <Link to="/gpa" className="footer-link" viewTransition>
            GPA
          </Link>
          <Link to="/about" className="footer-link" viewTransition>
            About
          </Link>
          <a href="https://github.com/tylerc122/GradeFlow" target="_blank" rel="noopener noreferrer" className="footer-link">
            GitHub
          </a>
        </nav>
        <p className="footer-legal">Not affiliated with Blackboard or Anthology.</p>
      </div>
    </footer>
  );
}
