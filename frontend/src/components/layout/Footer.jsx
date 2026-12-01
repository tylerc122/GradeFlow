import { Link } from "react-router";
import Logo from "../ui/Logo";
import { useAuth } from "../../state/auth";
import "./footer.css";

export default function Footer() {
  const { user } = useAuth();
  return (
    <footer className="footer">
      <div className="container footer-inner">
        <div className="footer-brand">
          <Logo />
          <p className="faint">Made by a student who got tired of doing this math by hand.</p>
        </div>
        <nav className="footer-cols" aria-label="Footer">
          <div>
            <h3>Tools</h3>
            <Link to="/calculator">Grade calculator</Link>
            <Link to="/gpa">GPA calculator</Link>
          </div>
          <div>
            <h3>Account</h3>
            {user ? (
              <>
                <Link to="/dashboard">Dashboard</Link>
                <Link to="/grades">Saved grades</Link>
              </>
            ) : (
              <>
                <Link to="/login">Log in</Link>
                <Link to="/register">Create account</Link>
              </>
            )}
          </div>
          <div>
            <h3>About</h3>
            <Link to="/about">The story</Link>
            <a href="https://github.com/tylerc122/GradeFlow" target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          </div>
        </nav>
      </div>
      <div className="container footer-base faint">
        <span>© {new Date().getFullYear()} GradeFlow</span>
        <span>Not affiliated with Blackboard or Anthology.</span>
      </div>
    </footer>
  );
}
