export function LogoMark({ size = 24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" style={{ fill: "oklch(0.215 0.01 95)" }} />
      <path
        d="M9 20.5c3.2 0 4.4-9 7.6-9s3.2 6 6.4 6"
        style={{ fill: "none", stroke: "var(--accent)" }}
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** The wordmark: set in the text face, with the pen tick a teacher puts next to a right answer. */
export default function Logo() {
  return (
    <span className="logo">
      GradeFlow
      <svg className="logo-tick" viewBox="0 0 16 12" aria-hidden width="13" height="10">
        <path d="M1.5 6.5 L5.6 10.2 L14.5 1.6" />
      </svg>
    </span>
  );
}
