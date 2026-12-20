/**
 * Top-down head path (x, y in metres) at equal scale on both axes, with a scale bar.
 * A step far longer than the path's typical step is drawn as a jump; a constant pose collapses
 * to a single point and says so.
 */
import { num } from "../../lib/format";
import { useElementWidth } from "./core";

interface Props {
  points: [number, number][];
  height?: number;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const NICE = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10];

export function HeadPath({ points, height = 260 }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY);
  const constant = points.length > 0 && span < 1e-9;
  const steps = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  const typical = median(steps);
  const jumpLimit = Math.max(0.2, typical * 12);
  const jumps = steps.map((s, i) => ({ s, i })).filter((d) => d.s > jumpLimit);

  const pad = 24;
  const box = Math.max(10, Math.min(width - 2 * pad, height - 2 * pad - 18));
  const scale = constant ? 1 : box / span;
  const ox = (width - box) / 2;
  const oy = pad;
  const cxm = (minX + maxX) / 2;
  const cym = (minY + maxY) / 2;
  // y axis up on screen means north; the path is a top-down view
  const px = (v: number) => ox + box / 2 + (v - cxm) * scale;
  const py = (v: number) => oy + box / 2 - (v - cym) * scale;
  const bar = NICE.find((n) => n * scale >= box / 5) ?? NICE[NICE.length - 1];

  const summary = constant
    ? "The head path is a single point, because the stored pose is the same on every frame."
    : `Top-down head path spanning ${num(maxX - minX, 2)} m by ${num(maxY - minY, 2)} m${jumps.length ? `, with ${jumps.length} jump${jumps.length > 1 ? "s" : ""} up to ${num(Math.max(...jumps.map((j) => j.s)), 2)} m between samples` : ""}.`;

  let d = "";
  points.forEach((p, i) => {
    const isJumpEnd = jumps.some((j) => j.i + 1 === i);
    d += `${i === 0 || isJumpEnd ? "M" : "L"}${px(p[0]).toFixed(1)} ${py(p[1]).toFixed(1)}`;
  });

  return (
    <div className="headpath chart-svg" ref={ref} style={{ height }}>
      {width > 0 && points.length > 0 ? (
        <svg width={width} height={height} role="img" aria-label={summary}>
          <rect x={ox} y={oy} width={box} height={box} className="headpath__frame" />
          {constant ? (
            <>
              <circle cx={width / 2} cy={oy + box / 2} r={5} className="marker" style={{ fill: "var(--accent)" }} />
              <text x={width / 2} y={oy + box / 2 + 22} textAnchor="middle" className="tick">
                one constant pose
              </text>
            </>
          ) : (
            <>
              <path d={d} className="line line--path" />
              {jumps.map((j) => {
                const a = points[j.i];
                const b = points[j.i + 1];
                return (
                  <g key={j.i}>
                    <line x1={px(a[0])} y1={py(a[1])} x2={px(b[0])} y2={py(b[1])} className="jump" />
                    <text x={(px(a[0]) + px(b[0])) / 2 + 6} y={(py(a[1]) + py(b[1])) / 2 - 6} className="mark-label">
                      {`jump ${num(j.s, 2)} m`}
                    </text>
                  </g>
                );
              })}
              <circle cx={px(points[0][0])} cy={py(points[0][1])} r={4.5} className="marker marker--ring" style={{ stroke: "var(--accent)" }} />
              <circle cx={px(points[points.length - 1][0])} cy={py(points[points.length - 1][1])} r={4.5} className="marker" style={{ fill: "var(--accent)" }} />
              <g transform={`translate(${ox}, ${oy + box + 14})`}>
                <line x1={0} x2={bar * scale} y1={0} y2={0} className="scalebar" />
                <line x1={0} x2={0} y1={-4} y2={4} className="scalebar" />
                <line x1={bar * scale} x2={bar * scale} y1={-4} y2={4} className="scalebar" />
                <text x={bar * scale + 6} y={4} className="tick">{bar >= 1 ? `${bar} m` : `${Math.round(bar * 100)} cm`}</text>
              </g>
            </>
          )}
        </svg>
      ) : null}
      <p className="visually-hidden">{summary}</p>
    </div>
  );
}
