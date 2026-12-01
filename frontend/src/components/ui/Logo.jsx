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

export default function Logo() {
  return (
    <span className="logo">
      <LogoMark />
      GradeFlow
    </span>
  );
}
