/**
 * Point estimates with 95% intervals on one shared axis, plus an optional one-sided upper bound
 * per row and a vertical spec limit. Used for the ship call and for rates by generation.
 */
import { type ReactNode, useState } from "react";
import { pct } from "../../lib/format";
import { type TooltipState, Tooltip, TipRow, linear, niceMax, niceTicks, useElementWidth } from "./core";

export interface IntervalRow {
  id: string;
  label: ReactNode;
  /** plain-text label for tooltips and the accessible summary */
  text: string;
  rate: number;
  ciLow: number;
  ciHigh: number;
  upper?: number;
  color?: string;
  note?: string;
}

interface Props {
  rows: IntervalRow[];
  limit?: { value: number; label: string };
  /** label for the upper bound marker, e.g. "one-sided 95% upper bound" */
  upperLabel?: string;
  xMax?: number;
  ariaLabel: string;
  labelWidth?: number;
  rowHeight?: number;
}

const PAD_TOP = 26;
const PAD_BOTTOM = 26;

export function IntervalChart({ rows, limit, upperLabel = "upper bound", xMax, ariaLabel, labelWidth = 150, rowHeight = 46 }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const narrow = width > 0 && width < 520;
  const lw = narrow ? 0 : labelWidth;
  const rowH = narrow ? rowHeight + 18 : rowHeight;
  const height = PAD_TOP + rows.length * rowH + PAD_BOTTOM;
  const maxVal = Math.max(limit?.value ?? 0, ...rows.map((r) => Math.max(r.ciHigh, r.upper ?? 0)));
  const top = xMax ?? niceMax(maxVal * 1.08, 5);
  const plotLeft = lw + 8;
  const plotRight = Math.max(plotLeft + 40, width - 16);
  const x = linear([0, top], [plotLeft, plotRight]);
  const ticks = niceTicks(0, top, narrow ? 4 : 6);
  const tickDigits = top < 0.05 ? 1 : 0;

  const show = (r: IntervalRow, px: number, py: number) => {
    setActive(r.id);
    setTip({
      x: px,
      y: py,
      content: (
        <>
          <div className="tooltip__title">{r.text}</div>
          <TipRow value={pct(r.rate)} label="observed" />
          <TipRow value={`${pct(r.ciLow)} to ${pct(r.ciHigh)}`} label="95% interval" />
          {r.upper !== undefined ? <TipRow value={pct(r.upper)} label={upperLabel} /> : null}
          {r.note ? <div className="tooltip__note">{r.note}</div> : null}
        </>
      ),
    });
  };
  const hide = () => {
    setActive(null);
    setTip(null);
  };

  return (
    <div className="chart-svg" ref={ref} style={{ height }}>
      {width > 0 ? (
        <svg width={width} height={height} role="group" aria-label={ariaLabel}>
          {limit ? <rect x={x(limit.value)} y={PAD_TOP - 6} width={Math.max(0, plotRight - x(limit.value))} height={rows.length * rowH + 6} className="fail-zone" /> : null}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={x(t)} x2={x(t)} y1={PAD_TOP - 6} y2={height - PAD_BOTTOM} className="grid" />
              <text x={x(t)} y={height - 8} textAnchor="middle" className="tick">
                {`${(t * 100).toFixed(tickDigits)}%`}
              </text>
            </g>
          ))}
          {limit ? (
            <g>
              <line x1={x(limit.value)} x2={x(limit.value)} y1={PAD_TOP - 10} y2={height - PAD_BOTTOM} className="limit-line" />
              <text x={x(limit.value)} y={PAD_TOP - 14} textAnchor={x(limit.value) > plotRight - 60 ? "end" : "middle"} className="limit-label">
                {limit.label}
              </text>
            </g>
          ) : null}
          {rows.map((r, i) => {
            const cy = PAD_TOP + i * rowH + (narrow ? rowH - 18 : rowH / 2);
            const color = r.color ?? "var(--accent)";
            const isActive = active === r.id;
            return (
              <g
                key={r.id}
                className={`irow${isActive ? " is-active" : ""}`}
                tabIndex={0}
                role="img"
                aria-label={`${r.text}: ${pct(r.rate)}, 95% interval ${pct(r.ciLow)} to ${pct(r.ciHigh)}${r.upper !== undefined ? `, ${upperLabel} ${pct(r.upper)}` : ""}`}
                onPointerEnter={() => show(r, x(r.ciHigh), cy - 12)}
                onPointerLeave={hide}
                onFocus={() => show(r, x(r.ciHigh), cy - 12)}
                onBlur={hide}
              >
                <rect x={0} y={cy - (narrow ? rowH - 8 : rowH / 2)} width={width} height={rowH} className="hit" />
                {narrow ? (
                  <text x={plotLeft} y={cy - 16} className="row-label">
                    {r.text}
                  </text>
                ) : (
                  <foreignObject x={0} y={cy - rowH / 2} width={lw} height={rowH}>
                    <div className="irow__label">{r.label}</div>
                  </foreignObject>
                )}
                <line x1={x(r.ciLow)} x2={x(r.ciHigh)} y1={cy} y2={cy} className="whisker" />
                <line x1={x(r.ciLow)} x2={x(r.ciLow)} y1={cy - 5} y2={cy + 5} className="whisker" />
                <line x1={x(r.ciHigh)} x2={x(r.ciHigh)} y1={cy - 5} y2={cy + 5} className="whisker" />
                {r.upper !== undefined ? (
                  <g>
                    <path d={`M${x(r.upper)} ${cy - 9}l5 -6h-10z`} className="upper-mark" />
                    <line x1={x(r.upper)} x2={x(r.upper)} y1={cy - 9} y2={cy + 2} className="upper-stem" />
                  </g>
                ) : null}
                <circle cx={x(r.rate)} cy={cy} r={5.5} className="dot" style={{ fill: color }} />
              </g>
            );
          })}
        </svg>
      ) : null}
      <Tooltip state={tip} width={width} />
    </div>
  );
}
