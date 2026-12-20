/** Small inline marks that sit beside their own figures: an interval strip and a thin split bar. */
import { pct } from "../../lib/format";

/** A tiny dot-and-whisker on a shared 0..max track, for tables. The text beside it carries the numbers. */
export function IntervalStrip({ rate, ciLow, ciHigh, max, color, width = 96 }: { rate: number; ciLow: number; ciHigh: number; max: number; color: string; width?: number }) {
  const h = 14;
  const s = (v: number) => 3 + (Math.min(v, max) / max) * (width - 6);
  const clipped = ciHigh > max;
  return (
    <svg width={width} height={h} className="strip" aria-hidden="true">
      <line x1={3} x2={width - 3} y1={h / 2} y2={h / 2} className="strip__track" />
      <line x1={s(ciLow)} x2={s(ciHigh)} y1={h / 2} y2={h / 2} className="strip__ci" />
      {clipped ? <path d={`M${width - 5} ${h / 2 - 4}l4 4l-4 4`} className="strip__ci" fill="none" /> : null}
      <circle cx={s(rate)} cy={h / 2} r={3.5} style={{ fill: color }} className="strip__dot" />
    </svg>
  );
}

export interface Part {
  id: string;
  label: string;
  value: number;
  color: string;
}

/** A thin segmented bar: one whole split into parts, figures listed beside it, no text on the bar. */
export function SplitBar({ parts, label }: { parts: Part[]; label: string }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div className="splitbar" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${pct(total ? p.value / total : 0)}`).join(", ")}`}>
      {shown.map((p) => (
        <span key={p.id} className="splitbar__part" style={{ flexGrow: p.value, background: p.color }} title={`${p.label} ${pct(total ? p.value / total : 0)}`} />
      ))}
    </div>
  );
}
