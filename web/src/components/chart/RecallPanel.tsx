/**
 * One small multiple: detection rate against planted defect size, one line per generation.
 * The first column, "clean", is the false-alarm rate on the cleaned base at the same threshold,
 * drawn as a ring so it reads as a different kind of point from the recall line.
 */
import { useState } from "react";
import { pct, sizeWithUnit } from "../../lib/format";
import { GENERATION_COLOR, type TooltipState, Tooltip, TipRow, linear, relativePoint, useElementWidth } from "./core";

export interface RecallSeries {
  generation: string;
  points: { size: number; recall: number; n: number }[];
  falseAlarm?: number;
}

interface Props {
  title: string;
  subtitle?: string;
  unit: string;
  sizes: number[];
  series: RecallSeries[];
  height?: number;
}

const M = { top: 10, right: 14, bottom: 26, left: 40 };

export function RecallPanel({ title, subtitle, unit, sizes, series, height = 170 }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const [col, setCol] = useState<number | null>(null);
  const hasClean = series.some((s) => s.falseAlarm !== undefined);
  const cats: { key: string; label: string; size?: number }[] = [
    ...(hasClean ? [{ key: "clean", label: "clean" }] : []),
    ...sizes.map((s) => ({ key: String(s), label: sizeWithUnit(s, unit), size: s })),
  ];
  const plotW = Math.max(40, width - M.left - M.right);
  const step = plotW / Math.max(1, cats.length);
  const cx = (i: number) => M.left + step * (i + 0.5);
  const y = linear([0, 1], [height - M.bottom, M.top]);
  const catIndex = (size: number) => cats.findIndex((c) => c.size === size);

  const summary = series
    .map((s) => `${s.generation}: ${s.points.map((p) => `${sizeWithUnit(p.size, unit)} ${pct(p.recall, 0)}`).join(", ")}${s.falseAlarm !== undefined ? `, false alarms ${pct(s.falseAlarm)}` : ""}`)
    .join("; ");

  const showCol = (i: number, px: number) => {
    setCol(i);
    const c = cats[i];
    setTip({
      x: px,
      y: M.top,
      content: (
        <>
          <div className="tooltip__title">{c.key === "clean" ? "Clean base, false alarms" : `Planted ${c.label}`}</div>
          {series.map((s) => {
            if (c.key === "clean") {
              return s.falseAlarm !== undefined ? <TipRow key={s.generation} color={GENERATION_COLOR[s.generation]} value={pct(s.falseAlarm)} label={s.generation} /> : null;
            }
            const p = s.points.find((pt) => pt.size === c.size);
            return p ? <TipRow key={s.generation} color={GENERATION_COLOR[s.generation]} value={pct(p.recall, 0)} label={`${s.generation}, n ${p.n}`} /> : null;
          })}
        </>
      ),
    });
  };

  return (
    <div className="panel">
      <div className="panel__title">{title}</div>
      {subtitle ? <div className="panel__sub">{subtitle}</div> : null}
      <div
        className="chart-svg"
        ref={ref}
        style={{ height }}
        tabIndex={0}
        role="img"
        aria-label={`${title}. Detection rate by planted size. ${summary}`}
        onPointerMove={(e) => {
          const { x } = relativePoint(e, e.currentTarget);
          const i = Math.min(cats.length - 1, Math.max(0, Math.floor((x - M.left) / step)));
          showCol(i, cx(i));
        }}
        onPointerLeave={() => {
          setCol(null);
          setTip(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          const next = col === null ? 0 : Math.min(cats.length - 1, Math.max(0, col + (e.key === "ArrowRight" ? 1 : -1)));
          showCol(next, cx(next));
        }}
        onFocus={() => showCol(0, cx(0))}
        onBlur={() => {
          setCol(null);
          setTip(null);
        }}
      >
        {width > 0 ? (
          <svg width={width} height={height} aria-hidden="true">
            {[0, 0.5, 1].map((t) => (
              <g key={t}>
                <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} className={t === 0 ? "baseline" : "grid"} />
                <text x={M.left - 6} y={y(t) + 4} textAnchor="end" className="tick">
                  {`${t * 100}%`}
                </text>
              </g>
            ))}
            {hasClean ? <line x1={M.left + step} x2={M.left + step} y1={M.top} y2={height - M.bottom} className="grid grid--sep" /> : null}
            {cats.map((c, i) => (
              <text key={c.key} x={cx(i)} y={height - 8} textAnchor="middle" className={`tick${c.key === "clean" ? " tick--muted" : ""}`}>
                {c.label}
              </text>
            ))}
            {col !== null ? <line x1={cx(col)} x2={cx(col)} y1={M.top} y2={height - M.bottom} className="crosshair" /> : null}
            {series.map((s) => {
              const color = GENERATION_COLOR[s.generation] ?? "var(--accent)";
              const pts = s.points
                .map((p) => ({ i: catIndex(p.size), p }))
                .filter((d) => d.i >= 0)
                .sort((a, b) => a.i - b.i);
              const d = pts.map((pt, k) => `${k ? "L" : "M"}${cx(pt.i)} ${y(pt.p.recall)}`).join("");
              return (
                <g key={s.generation}>
                  {pts.length > 1 ? <path d={d} className="line" style={{ stroke: color }} /> : null}
                  {pts.map((pt) => (
                    <circle key={pt.i} cx={cx(pt.i)} cy={y(pt.p.recall)} r={4} className="marker" style={{ fill: color }} />
                  ))}
                  {s.falseAlarm !== undefined && hasClean ? <circle cx={cx(0)} cy={y(s.falseAlarm)} r={4} className="marker marker--ring" style={{ stroke: color }} /> : null}
                </g>
              );
            })}
          </svg>
        ) : null}
        <Tooltip state={tip} width={width} />
      </div>
    </div>
  );
}
