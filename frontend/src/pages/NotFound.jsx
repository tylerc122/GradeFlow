import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { motion, useReducedMotion } from "motion/react";
import Button from "../components/ui/Button";
import AnimatedNumber from "../components/ui/AnimatedNumber";
import "./notfound.css";

const ease = [0.65, 0, 0.35, 1];

/**
 * The 404 is graded like a returned exam: the score rolls up from 000 on the same odometer
 * digits the calculator uses, the red pen circles it once it lands, and the page you asked
 * for is struck off the ledger as missing. It plays once; reduced motion gets the end state.
 */
export default function NotFound() {
  const reduce = useReducedMotion();
  const { pathname } = useLocation();
  const [score, setScore] = useState(reduce ? 404 : 0);
  const [landed, setLanded] = useState(!!reduce);

  useEffect(() => {
    if (reduce) return;
    const a = requestAnimationFrame(() => requestAnimationFrame(() => setScore(404)));
    const b = setTimeout(() => setLanded(true), 1250);
    return () => {
      cancelAnimationFrame(a);
      clearTimeout(b);
    };
  }, [reduce]);

  const draw = (delay) => ({
    initial: { pathLength: reduce ? 1 : 0 },
    animate: { pathLength: landed ? 1 : 0 },
    transition: { duration: reduce ? 0 : 0.55, ease, delay: landed && !reduce ? delay : 0 },
  });

  return (
    <div className="page container nf">
      <div className="nf-grade" aria-hidden>
        <AnimatedNumber value={score} decimals={0} pad={3} className="nf-num" />
        <svg className="nf-ring" viewBox="0 0 100 64" preserveAspectRatio="none" focusable="false">
          <motion.path d="M62 6 C 30 1, 4 13, 4 33 C 4 53, 33 61, 62 58 C 88 55, 98 41, 95 24 C 92 9, 70 2, 38 9" {...draw(0)} />
        </svg>
        <motion.span
          className="nf-margin"
          initial={{ opacity: reduce ? 1 : 0 }}
          animate={{ opacity: landed ? 1 : 0 }}
          transition={{ duration: 0.3, delay: landed && !reduce ? 0.45 : 0 }}
        >
          See me.
        </motion.span>
      </div>

      <div className="nf-body paper bound">
        <h1 className="nf-title">This page isn't in the gradebook.</h1>
        <p className="nf-sub">The link might be old, or the calculation it pointed to got deleted.</p>

        <table className="ledger nf-ledger">
          <thead>
            <tr>
              <th scope="col">Page</th>
              <th scope="col">Status</th>
              <th scope="col" className="num">
                Points
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">
                <span className="nf-path">
                  {pathname}
                  <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden focusable="false">
                    <motion.path d="M1 6.5 C 30 4, 62 7.5, 99 3.5" {...draw(0.35)} />
                  </svg>
                </span>
              </th>
              <td className="nf-missing">Missing</td>
              <td className="num faint">– / –</td>
            </tr>
          </tbody>
        </table>
        <p className="nf-note">Good news, it isn't weighted. Your grade's fine.</p>

        <div className="nf-actions">
          <Button variant="primary" to="/">
            Go home
          </Button>
          <Button variant="ghost" to="/calculator">
            Open the calculator
          </Button>
        </div>
      </div>
    </div>
  );
}
