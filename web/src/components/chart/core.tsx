/**
 * Chart building blocks: sizing, scales, ticks, the figure frame with its table toggle,
 * the legend and the tooltip. Charts are hand-written SVG following the dataviz guidance:
 * thin marks, hairline grid, text in text tokens, a table view for every chart.
 */
import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";

/** Width of an element, tracked with ResizeObserver. */
export function useElementWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      setWidth((prev) => (prev === w ? prev : w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export type Scale = ((v: number) => number) & { domain: [number, number]; range: [number, number] };

export function linear(domain: [number, number], range: [number, number]): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  const f = ((v: number) => r0 + (v - d0) * k) as Scale;
  f.domain = domain;
  f.range = range;
  return f;
}

/** Round tick values covering [min, max], about `count` of them. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) return [min];
  const span = max - min;
  let step = 10 ** Math.floor(Math.log10(span / count));
  const err = (count / span) * step;
  if (err <= 0.15) step *= 10;
  else if (err <= 0.35) step *= 5;
  else if (err <= 0.75) step *= 2;
  const start = Math.ceil(min / step - 1e-9) * step;
  const out: number[] = [];
  for (let v = start; v <= max + step * 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out.map((v) => +v.toPrecision(12));
}

/** The smallest round number at or above max, so the top tick closes the axis. */
export function niceMax(max: number, count = 5): number {
  if (!(max > 0)) return 1;
  const ticks = niceTicks(0, max, count);
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : max;
  const top = ticks[ticks.length - 1];
  return top >= max - 1e-12 ? top : +(top + step).toPrecision(12);
}

interface ChartFrameProps {
  title: ReactNode;
  subtitle?: ReactNode;
  legend?: ReactNode;
  caption?: ReactNode;
  table: ReactNode;
  children: ReactNode;
  className?: string;
  /** heading level for the title, defaults to h3 */
  level?: 2 | 3 | 4;
  id?: string;
}

/** A chart in a figure, with a title, optional legend, caption and a chart/table toggle. */
export function ChartFrame({ title, subtitle, legend, caption, table, children, className, level = 3, id }: ChartFrameProps) {
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();
  const H = `h${level}` as "h2" | "h3" | "h4";
  return (
    <figure className={`chart${className ? ` ${className}` : ""}`} aria-labelledby={titleId} id={id}>
      <div className="chart__head">
        <div className="chart__titles">
          <H className="chart__title" id={titleId}>
            {title}
          </H>
          {subtitle ? <p className="chart__sub">{subtitle}</p> : null}
        </div>
        <button type="button" className="btn btn--small chart__toggle" aria-pressed={showTable} onClick={() => setShowTable((s) => !s)}>
          {showTable ? "Show chart" : "Show table"}
        </button>
      </div>
      {legend && !showTable ? <div className="chart__legend">{legend}</div> : null}
      <div className="chart__body">{showTable ? <div className="table-wrap">{table}</div> : children}</div>
      {caption ? <figcaption className="chart__caption">{caption}</figcaption> : null}
    </figure>
  );
}

export function Legend({ children, label = "Legend" }: { children: ReactNode; label?: string }) {
  return (
    <ul className="legend" aria-label={label}>
      {children}
    </ul>
  );
}

/** A legend entry. `shape` mirrors the mark: a line key for lines, a square for bars. */
export function LegendItem({ color, shape = "line", children }: { color: string; shape?: "line" | "square" | "dot" | "ring" | "band"; children: ReactNode }) {
  return (
    <li className="legend__item">
      <svg width="18" height="10" aria-hidden="true" className="legend__key">
        {shape === "line" ? <line x1="1" y1="5" x2="17" y2="5" stroke={color} strokeWidth="2" strokeLinecap="round" /> : null}
        {shape === "square" ? <rect x="4" y="0" width="10" height="10" rx="2" fill={color} /> : null}
        {shape === "dot" ? <circle cx="9" cy="5" r="4" fill={color} /> : null}
        {shape === "ring" ? <circle cx="9" cy="5" r="3.5" fill="var(--surface)" stroke={color} strokeWidth="2" /> : null}
        {shape === "band" ? <rect x="1" y="0" width="16" height="10" rx="2" fill={color} /> : null}
      </svg>
      <span>{children}</span>
    </li>
  );
}

export interface TooltipState {
  x: number;
  y: number;
  content: ReactNode;
}

/** Tooltip positioned inside a relatively positioned chart body; flips to stay in bounds. */
export function Tooltip({ state, width }: { state: TooltipState | null; width: number }) {
  if (!state) return null;
  const flip = state.x > width - 200;
  return (
    <div
      className="tooltip"
      aria-hidden="true"
      style={{
        left: flip ? undefined : state.x + 12,
        right: flip ? Math.max(4, width - state.x + 12) : undefined,
        top: Math.max(0, state.y - 8),
      }}
    >
      {state.content}
    </div>
  );
}

/** One row in a tooltip: a short line key, the value first, then the label. */
export function TipRow({ color, value, label }: { color?: string; value: ReactNode; label: ReactNode }) {
  return (
    <div className="tooltip__row">
      {color ? (
        <svg width="12" height="8" aria-hidden="true">
          <line x1="1" y1="4" x2="11" y2="4" stroke={color} strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : null}
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

/** Pointer position relative to an element. */
export function relativePoint(e: { clientX: number; clientY: number }, el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

/** Series colors by generation (categorical slots 1 to 3, fixed order). */
export const GENERATION_COLOR: Record<string, string> = {
  current: "var(--series-1)",
  mono: "var(--series-2)",
  legacy: "var(--series-3)",
};

/** Hand colors (slots 1 and 2), the same as the overlays drawn on frames. */
export const HAND_COLOR = { left: "var(--series-1)", right: "var(--series-2)" } as const;

export const SEVERITY_COLOR: Record<string, string> = {
  critical: "var(--critical)",
  major: "var(--serious)",
  minor: "var(--warning)",
  info: "var(--ink-3)",
};
