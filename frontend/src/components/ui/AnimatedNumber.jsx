/**
 * A number whose digits roll to their new value, odometer style, so you can see a grade
 * move when you change a score. Each digit is a column of 0-9 moved with a CSS transform
 * transition: no layout work per frame, and a new value mid-roll retargets from wherever
 * the column is (interruptible). Digits are keyed from the right, so 9.8 -> 10.2 keeps the
 * ones and tenths columns in place and only adds the tens.
 *
 * Screen readers get the plain value; the columns are aria-hidden.
 */
const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

function Digit({ d }) {
  return (
    <span className="roll-col">
      <span className="roll-ghost">0</span>
      <span className="roll-strip" style={{ transform: `translateY(${-d * 10}%)` }}>
        {DIGITS.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </span>
    </span>
  );
}

export default function AnimatedNumber({ value, decimals = 1, suffix = "", fallback = "–", className, pad = 0 }) {
  const cls = className ? `tnum roll ${className}` : "tnum roll";
  if (value == null || !Number.isFinite(value)) return <span className={cls}>{fallback}</span>;
  // pad: a fixed digit count, so a number that rolls from 0 up to 404 has its width from the start
  const text = value.toFixed(decimals).padStart(pad, "0");
  const chars = [...text];
  return (
    <span className={cls}>
      <span className="visually-hidden">
        {text}
        {suffix}
      </span>
      <span aria-hidden className="roll-chars">
        {chars.map((c, i) => {
          const k = chars.length - i;
          return c >= "0" && c <= "9" ? <Digit key={`d${k}`} d={+c} /> : <span key={`s${k}`}>{c}</span>;
        })}
        {suffix && <span className="roll-suffix">{suffix}</span>}
      </span>
    </span>
  );
}
