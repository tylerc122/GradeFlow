import { useId, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { shortDate } from "../../lib/format";

/** Overall grade per saved calculation over time. Plain SVG, draws in once. */
export default function TrendChart({ points, height = 180 }) {
  const reduce = useReducedMotion();
  const gid = useId();
  const [hover, setHover] = useState(null);
  const W = 640;
  const H = height;
  const pad = { t: 16, r: 12, b: 26, l: 34 };

  const { path, area, dots, ticks } = useMemo(() => {
    const vals = points.map((p) => p.grade);
    const lo = Math.max(0, Math.floor((Math.min(...vals) - 5) / 10) * 10);
    const hi = Math.min(110, Math.max(100, Math.ceil((Math.max(...vals) + 2) / 10) * 10));
    const x = (i) => pad.l + (points.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (points.length - 1)) * (W - pad.l - pad.r));
    const y = (v) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);
    const dots = points.map((p, i) => ({ ...p, cx: x(i), cy: y(p.grade) }));
    const path = dots.map((d, i) => `${i ? "L" : "M"}${d.cx.toFixed(1)},${d.cy.toFixed(1)}`).join(" ");
    const area = `${path} L${dots[dots.length - 1].cx.toFixed(1)},${H - pad.b} L${dots[0].cx.toFixed(1)},${H - pad.b} Z`;
    const ticks = [];
    for (let v = lo; v <= hi; v += (hi - lo) / 2) ticks.push({ v, y: y(v) });
    return { path, area, dots, ticks };
  }, [points, H, pad.b, pad.l, pad.r, pad.t]);

  const active = hover != null ? dots[hover] : null;

  return (
    <div className="trend">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Overall grade across ${points.length} saved calculations`} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.35" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t.v}>
            <line x1={pad.l} x2={W - pad.r} y1={t.y} y2={t.y} className="trend-grid" />
            <text x={pad.l - 8} y={t.y + 4} className="trend-tick" textAnchor="end">
              {Math.round(t.v)}
            </text>
          </g>
        ))}
        <motion.path d={area} fill={`url(#${gid})`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, delay: reduce ? 0 : 0.4 }} />
        <motion.path
          d={path}
          className="trend-line"
          initial={{ pathLength: reduce ? 1 : 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.9, ease: [0.77, 0, 0.175, 1] }}
        />
        {dots.map((d, i) => (
          <g key={i}>
            <circle cx={d.cx} cy={d.cy} r={hover === i ? 5 : 3.5} className="trend-dot" />
            <rect
              x={d.cx - 14}
              y={pad.t}
              width={28}
              height={H - pad.t - pad.b}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              tabIndex={0}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${d.name}: ${d.grade.toFixed(1)}%`}
            />
          </g>
        ))}
      </svg>
      <div className="trend-readout" aria-live="polite">
        {active ? (
          <>
            <strong className="tnum">{active.grade.toFixed(1)}%</strong> <span className="faint">{active.name} · {shortDate(active.date)}</span>
          </>
        ) : (
          <span className="faint">Hover a point to see which class it was.</span>
        )}
      </div>
    </div>
  );
}
