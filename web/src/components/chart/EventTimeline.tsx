/**
 * Events across an episode, one lane per check, on a time axis. Spans wear the severity status
 * color and every lane is labelled, so color never carries the meaning alone.
 */
import { useState } from "react";
import type { EpisodeDetail } from "../../data/types";
import { int, num } from "../../lib/format";
import { SEVERITY_COLOR, type TooltipState, Tooltip, TipRow, linear, niceTicks, useElementWidth } from "./core";

interface Props {
  detail: EpisodeDetail;
  checkName: (id: string) => string;
}

const LANE = 26;
const AXIS = 24;

export function EventTimeline({ detail, checkName }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const lanes = [...new Set(detail.events.map((e) => e.checkId))];
  const narrow = width > 0 && width < 560;
  const labelW = narrow ? 0 : 190;
  const laneH = narrow ? LANE + 16 : LANE;
  const height = Math.max(1, lanes.length) * laneH + AXIS;
  const dur = detail.frames / detail.fps;
  const x = linear([0, dur], [labelW, Math.max(labelW + 40, width - 12)]);
  const ticks = niceTicks(0, dur, narrow ? 4 : 8);

  if (lanes.length === 0) {
    return <p className="empty-note">No events. Every gate, verifier and monitor passed on this episode.</p>;
  }

  return (
    <div className="chart-svg" ref={ref} style={{ height }}>
      {width > 0 ? (
        <svg width={width} height={height} role="group" aria-label={`Events across the episode, ${detail.events.length} in ${lanes.length} checks`}>
          {ticks.map((tk) => (
            <g key={tk}>
              <line x1={x(tk)} x2={x(tk)} y1={0} y2={height - AXIS} className="grid" />
              <text x={x(tk)} y={height - 6} textAnchor="middle" className="tick">{`${tk} s`}</text>
            </g>
          ))}
          {lanes.map((lane, li) => {
            const y0 = li * laneH + (narrow ? 16 : 0);
            return (
              <g key={lane}>
                {narrow ? (
                  <text x={labelW} y={y0 - 4} className="row-label">
                    {checkName(lane)}
                  </text>
                ) : (
                  <text x={labelW - 10} y={y0 + LANE / 2 + 4} textAnchor="end" className="row-label">
                    {checkName(lane)}
                  </text>
                )}
                <line x1={x(0)} x2={x(dur)} y1={y0 + LANE / 2} y2={y0 + LANE / 2} className="lane" />
                {detail.events
                  .filter((ev) => ev.checkId === lane)
                  .map((ev, i) => {
                    const x0 = x(ev.startFrame / detail.fps);
                    const x1 = x(ev.endFrame / detail.fps);
                    const w = Math.max(3, x1 - x0);
                    const label = `${checkName(ev.checkId)}, ${ev.severity}: ${ev.label}. Frames ${int(ev.startFrame)} to ${int(ev.endFrame)}, ${num(ev.startFrame / detail.fps, 1)} to ${num(ev.endFrame / detail.fps, 1)} s`;
                    const show = () =>
                      setTip({
                        x: Math.min(x0 + w, width - 8),
                        y: y0,
                        content: (
                          <>
                            <div className="tooltip__title">{checkName(ev.checkId)}</div>
                            <div className="tooltip__note">{ev.label}</div>
                            <TipRow value={`${int(ev.startFrame)} to ${int(ev.endFrame)}`} label="frames, end exclusive" />
                            <TipRow value={`${num(ev.startFrame / detail.fps, 2)} to ${num(ev.endFrame / detail.fps, 2)} s`} label={ev.severity} />
                          </>
                        ),
                      });
                    return (
                      <g key={i} tabIndex={0} role="img" aria-label={label} onPointerEnter={show} onPointerLeave={() => setTip(null)} onFocus={show} onBlur={() => setTip(null)} className="event">
                        <rect x={x0 - 4} y={y0} width={w + 8} height={LANE} className="hit" />
                        <rect x={x0} y={y0 + 6} width={w} height={LANE - 12} rx={2} style={{ fill: SEVERITY_COLOR[ev.severity] }} className="event__mark" />
                      </g>
                    );
                  })}
              </g>
            );
          })}
        </svg>
      ) : null}
      <Tooltip state={tip} width={width} />
    </div>
  );
}
