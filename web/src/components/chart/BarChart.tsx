/**
 * Horizontal bars from one baseline, with optional interval whiskers and the value at the tip.
 * Bars are at most 24px thick with a 4px rounded data end, square at the baseline.
 */
import { type ReactNode, useState } from "react";
import { type TooltipState, Tooltip, TipRow, linear, niceMax, niceTicks, useElementWidth } from "./core";

export interface BarRow {
  id: string;
  label: string;
  value: number;
  ciLow?: number;
  ciHigh?: number;
  color: string;
  detail?: ReactNode;
}

interface Props {
  rows: BarRow[];
  format: (v: number) => string;
  ariaLabel: string;
  max?: number;
  labelWidth?: number;
  thickness?: number;
  intervalLabel?: string;
}

const BAR_GAP = 18;

export function BarChart({ rows, format, ariaLabel, max, labelWidth = 210, thickness = 18, intervalLabel = "interval" }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const narrow = width > 0 && width < 560;
  const lw = narrow ? 0 : labelWidth;
  const labelBand = narrow ? 18 : 0;
  const rowH = thickness + BAR_GAP + labelBand;
  const axisH = 24;
  const height = rows.length * rowH + axisH;
  const dataMax = Math.max(...rows.map((r) => Math.max(r.value, r.ciHigh ?? 0)));
  const top = max ?? niceMax(dataMax, 4);
  const valueRoom = narrow ? 64 : 80;
  const x = linear([0, top], [lw, Math.max(lw + 40, width - valueRoom)]);
  const ticks = niceTicks(0, top, narrow ? 3 : 5);

  const show = (r: BarRow, px: number, py: number) => {
    setActive(r.id);
    setTip({
      x: px,
      y: py,
      content: (
        <>
          <div className="tooltip__title">{r.label}</div>
          <TipRow value={format(r.value)} label="estimate" />
          {r.ciLow !== undefined && r.ciHigh !== undefined ? <TipRow value={`${format(r.ciLow)} to ${format(r.ciHigh)}`} label={intervalLabel} /> : null}
          {r.detail ? <div className="tooltip__note">{r.detail}</div> : null}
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
          {ticks.map((t) => (
            <g key={t}>
              <line x1={x(t)} x2={x(t)} y1={0} y2={height - axisH} className="grid" />
              <text x={x(t)} y={height - 6} textAnchor="middle" className="tick">
                {format(t)}
              </text>
            </g>
          ))}
          {rows.map((r, i) => {
            const y0 = i * rowH + labelBand + BAR_GAP / 2;
            const cy = y0 + thickness / 2;
            const x0 = x(0);
            const w = Math.max(0, x(r.value) - x0);
            const radius = Math.min(4, w / 2, thickness / 2);
            // rounded data end, square at the baseline
            const path =
              w <= 0
                ? ""
                : `M${x0} ${y0}h${w - radius}a${radius} ${radius} 0 0 1 ${radius} ${radius}v${thickness - 2 * radius}a${radius} ${radius} 0 0 1 ${-radius} ${radius}h${-(w - radius)}z`;
            const hasCi = r.ciLow !== undefined && r.ciHigh !== undefined;
            const labelX = Math.max(x(r.value), hasCi ? x(r.ciHigh!) : 0) + 8;
            return (
              <g
                key={r.id}
                className={`brow${active === r.id ? " is-active" : ""}`}
                tabIndex={0}
                role="img"
                aria-label={`${r.label}: ${format(r.value)}${hasCi ? `, ${intervalLabel} ${format(r.ciLow!)} to ${format(r.ciHigh!)}` : ""}`}
                onPointerEnter={() => show(r, labelX, y0)}
                onPointerLeave={hide}
                onFocus={() => show(r, labelX, y0)}
                onBlur={hide}
              >
                <rect x={0} y={i * rowH} width={width} height={rowH} className="hit" />
                {narrow ? (
                  <text x={x0} y={y0 - 6} className="row-label">
                    {r.label}
                  </text>
                ) : (
                  <foreignObject x={0} y={i * rowH} width={lw - 12} height={rowH}>
                    <div className="brow__label">{r.label}</div>
                  </foreignObject>
                )}
                {path ? <path d={path} style={{ fill: r.color }} className="bar" /> : null}
                {hasCi ? (
                  <g className="ci">
                    <line x1={x(r.ciLow!)} x2={x(r.ciHigh!)} y1={cy} y2={cy} />
                    <line x1={x(r.ciLow!)} x2={x(r.ciLow!)} y1={cy - 5} y2={cy + 5} />
                    <line x1={x(r.ciHigh!)} x2={x(r.ciHigh!)} y1={cy - 5} y2={cy + 5} />
                  </g>
                ) : null}
                <text x={labelX} y={cy + 4} className="value-label">
                  {format(r.value)}
                </text>
              </g>
            );
          })}
          <line x1={x(0)} x2={x(0)} y1={0} y2={height - axisH} className="baseline" />
        </svg>
      ) : null}
      <Tooltip state={tip} width={width} />
    </div>
  );
}
