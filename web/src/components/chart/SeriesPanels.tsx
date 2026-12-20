/**
 * Small multiples of time series on a shared time axis with one synchronized crosshair.
 * Each panel's header doubles as its readout: the values at the crosshair, or the peak values
 * when nothing is hovered. Arrow keys move the crosshair when the group has focus.
 */
import { type KeyboardEvent, type PointerEvent, useMemo, useState } from "react";
import { num } from "../../lib/format";
import { SEVERITY_COLOR, linear, niceMax, niceTicks, relativePoint, useElementWidth } from "./core";

export interface SeriesDef {
  key: string;
  label: string;
  color: string;
  values: number[];
}

export interface PanelDef {
  id: string;
  title: string;
  unit: string;
  format?: (v: number) => string;
  series: SeriesDef[];
  /** shared upper bound for the y axis, so two panels can be compared directly */
  yMax?: number;
  note?: string;
}

export interface Band {
  start: number;
  end: number;
  severity: string;
  label: string;
}

interface Props {
  t: number[];
  panels: PanelDef[];
  bands?: Band[];
  ariaLabel: string;
}

const M = { left: 48, right: 12 };
const PLOT_H = 86;
const AXIS_H = 22;

function nearestIndex(t: number[], v: number): number {
  let lo = 0;
  let hi = t.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < v) lo = mid;
    else hi = mid;
  }
  return Math.abs(t[lo] - v) <= Math.abs(t[hi] - v) ? lo : hi;
}

function argMax(values: number[]): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}

export function SeriesPanels({ t, panels, bands = [], ariaLabel }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [idx, setIdx] = useState<number | null>(null);
  const tMax = t.length ? t[t.length - 1] + (t.length > 1 ? (t[1] - t[0]) / 2 : 0) : 1;
  const plotRight = Math.max(M.left + 40, width - M.right);
  const x = useMemo(() => linear([0, tMax], [M.left, plotRight]), [tMax, plotRight]);
  const xTicks = niceTicks(0, tMax, width < 480 ? 4 : 8);

  const paths = useMemo(() => {
    if (width === 0) return [];
    return panels.map((p) => {
      const dataMax = Math.max(0, ...p.series.flatMap((s) => s.values));
      const top = p.yMax ?? niceMax(dataMax || 1, 3);
      const y = linear([0, top], [PLOT_H - 2, 6]);
      return {
        top,
        y,
        lines: p.series.map((s) => {
          let d = "";
          for (let i = 0; i < s.values.length; i++) d += `${i ? "L" : "M"}${x(t[i]).toFixed(1)} ${y(Math.min(top, s.values[i])).toFixed(1)}`;
          return d;
        }),
      };
    });
  }, [panels, t, width, x]);

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const { x: px } = relativePoint(e, e.currentTarget);
    if (px < M.left || px > plotRight) return setIdx(null);
    setIdx(nearestIndex(t, (px - M.left) / (plotRight - M.left) * tMax));
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = t.length;
    if (!n) return;
    const big = Math.max(1, Math.round(n / 40));
    const cur = idx ?? 0;
    let next: number | null = cur;
    if (e.key === "ArrowRight") next = Math.min(n - 1, cur + (e.shiftKey ? big : 1));
    else if (e.key === "ArrowLeft") next = Math.max(0, cur - (e.shiftKey ? big : 1));
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Escape") next = null;
    else return;
    e.preventDefault();
    setIdx(next);
  };

  return (
    <div
      className="series"
      ref={ref}
      tabIndex={0}
      role="group"
      aria-label={`${ariaLabel}. Use the left and right arrow keys to move the readout through time.`}
      onPointerMove={onMove}
      onPointerLeave={() => setIdx(null)}
      onKeyDown={onKey}
    >
      <div className="series__time" aria-live="polite">
        {idx !== null ? `t = ${num(t[idx], 1)} s` : "Peak values shown. Hover or use the arrow keys for a time."}
      </div>
      {panels.map((p, pi) => {
        const fmt = p.format ?? ((v: number) => num(v, 2));
        const geo = paths[pi];
        return (
          <section className="series__panel" key={p.id} aria-label={p.title}>
            <header className="series__head">
              <span className="series__title">
                {p.title} <span className="muted">{p.unit}</span>
              </span>
              <span className="series__values">
                {p.series.map((s) => {
                  const at = idx ?? argMax(s.values);
                  return (
                    <span key={s.key} className="series__value">
                      <svg width="12" height="8" aria-hidden="true">
                        <line x1="1" y1="4" x2="11" y2="4" stroke={s.color} strokeWidth="2" strokeLinecap="round" />
                      </svg>
                      {s.label ? <span className="muted">{s.label}</span> : null}
                      <strong>{fmt(s.values[at] ?? NaN)}</strong>
                      {idx === null ? <span className="muted">peak</span> : null}
                    </span>
                  );
                })}
              </span>
            </header>
            <div className="series__plot" style={{ height: PLOT_H }}>
              {width > 0 && geo ? (
                <svg width={width} height={PLOT_H} aria-hidden="true">
                  {bands.map((b, i) => (
                    <rect key={i} x={x(b.start)} y={0} width={Math.max(2, x(b.end) - x(b.start))} height={PLOT_H} className="band" style={{ fill: SEVERITY_COLOR[b.severity] }} />
                  ))}
                  {xTicks.map((tk) => (
                    <line key={tk} x1={x(tk)} x2={x(tk)} y1={0} y2={PLOT_H} className="grid" />
                  ))}
                  <line x1={M.left} x2={plotRight} y1={geo.y(0)} y2={geo.y(0)} className="baseline" />
                  <text x={M.left - 6} y={geo.y(geo.top) + 4} textAnchor="end" className="tick">
                    {fmt(geo.top)}
                  </text>
                  <text x={M.left - 6} y={geo.y(0) + 3} textAnchor="end" className="tick">
                    0
                  </text>
                  {geo.lines.map((d, si) => (
                    <path key={p.series[si].key} d={d} className="line line--dense" style={{ stroke: p.series[si].color }} />
                  ))}
                  {idx !== null ? <line x1={x(t[idx])} x2={x(t[idx])} y1={0} y2={PLOT_H} className="crosshair" /> : null}
                  {idx !== null
                    ? p.series.map((s) => (
                        <circle key={s.key} cx={x(t[idx])} cy={geo.y(Math.min(geo.top, s.values[idx] ?? 0))} r={4} className="marker" style={{ fill: s.color }} />
                      ))
                    : null}
                </svg>
              ) : null}
            </div>
            {p.note ? <p className="series__note">{p.note}</p> : null}
          </section>
        );
      })}
      <div className="series__axis" style={{ height: AXIS_H }}>
        {width > 0 ? (
          <svg width={width} height={AXIS_H} aria-hidden="true">
            {xTicks.map((tk) => (
              <text key={tk} x={x(tk)} y={14} textAnchor="middle" className="tick">
                {`${tk} s`}
              </text>
            ))}
          </svg>
        ) : null}
      </div>
    </div>
  );
}
