import { use } from "react";
import { Link } from "../app/router";
import { ChartFrame, HAND_COLOR, Legend, LegendItem } from "../components/chart/core";
import { EventTimeline } from "../components/chart/EventTimeline";
import { HeadPath } from "../components/chart/HeadPath";
import { type PanelDef, SeriesPanels } from "../components/chart/SeriesPanels";
import {
  Chip,
  Crumbs,
  ExternalLink,
  Facts,
  PageHeader,
  Section,
  SeverityBadge,
} from "../components/ui";
import { dataUrl, loadChecks, loadEpisodeDetail, loadEpisodes } from "../data/load";
import { QA_FIELD_VIEW, metricLabel } from "../data/metrics";
import type { Check, EpisodeRow } from "../data/types";
import { capital, int, num, pct, seconds } from "../lib/format";

function EpisodeDetailBody({
  row,
  checkById,
}: {
  row: EpisodeRow;
  checkById: Map<string, Check>;
}) {
  const detail = use(loadEpisodeDetail(row.id));
  const checkName = (id: string) => checkById.get(id)?.name ?? id;

  const bands = detail.events.map((ev) => ({
    start: ev.startFrame / detail.fps,
    end: ev.endFrame / detail.fps,
    severity: ev.severity,
    label: ev.label,
  }));

  const wristMax = Math.max(
    0.5,
    ...detail.series.wristSpeedWorld.left,
    ...detail.series.wristSpeedWorld.right,
    ...detail.series.wristSpeedCamera.left,
    ...detail.series.wristSpeedCamera.right,
  );

  const panels: PanelDef[] = [
    {
      id: "headSpeed",
      title: "Head linear speed",
      unit: "m/s",
      format: (v) => `${num(v, 2)}`,
      series: [{ key: "head", label: "head", color: "var(--accent)", values: detail.series.headSpeed }],
    },
    {
      id: "headRotSpeed",
      title: "Head angular speed",
      unit: "deg/s",
      format: (v) => `${num(v, 1)}`,
      series: [{ key: "headRot", label: "head", color: "var(--series-3)", values: detail.series.headRotSpeed }],
    },
    {
      id: "wristWorld",
      title: "Wrist speed in world frame",
      unit: "m/s",
      yMax: wristMax,
      format: (v) => `${num(v, 2)}`,
      series: [
        { key: "l", label: "left", color: HAND_COLOR.left, values: detail.series.wristSpeedWorld.left },
        { key: "r", label: "right", color: HAND_COLOR.right, values: detail.series.wristSpeedWorld.right },
      ],
      note: "Shared vertical scale with camera-frame wrist speed below so SLAM jumps stand out.",
    },
    {
      id: "wristCam",
      title: "Wrist speed in camera frame",
      unit: "m/s",
      yMax: wristMax,
      format: (v) => `${num(v, 2)}`,
      series: [
        { key: "l", label: "left", color: HAND_COLOR.left, values: detail.series.wristSpeedCamera.left },
        { key: "r", label: "right", color: HAND_COLOR.right, values: detail.series.wristSpeedCamera.right },
      ],
    },
    {
      id: "outOfView",
      title: "Hand outside camera image",
      unit: "share of bin",
      yMax: 1,
      format: (v) => pct(v, 0),
      series: [
        { key: "l", label: "left", color: HAND_COLOR.left, values: detail.series.outOfView.left },
        { key: "r", label: "right", color: HAND_COLOR.right, values: detail.series.outOfView.right },
      ],
    },
    {
      id: "boneDev",
      title: "Max relative bone deviation",
      unit: "fraction off median",
      format: (v) => pct(v, 0),
      series: [
        { key: "l", label: "left", color: HAND_COLOR.left, values: detail.series.boneDev.left },
        { key: "r", label: "right", color: HAND_COLOR.right, values: detail.series.boneDev.right },
      ],
    },
  ];

  const xs = detail.headPathXY.map((p) => p[0]);
  const ys = detail.headPathXY.map((p) => p[1]);
  const spanX = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
  const spanY = ys.length ? Math.max(...ys) - Math.min(...ys) : 0;

  return (
    <>
      <Section id="events" title={`Events (${int(detail.events.length)})`}>
        <ChartFrame
          title="Flagged and monitor spans across time"
          subtitle={`${int(detail.frames)} frames at ${num(detail.fps, 0)} fps (${seconds(detail.frames / detail.fps)})`}
          table={
            <table>
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Severity</th>
                  <th className="num">Frames</th>
                  <th className="num">Time</th>
                  <th>Label</th>
                </tr>
              </thead>
              <tbody>
                {detail.events.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="muted">
                      No events recorded for this episode.
                    </td>
                  </tr>
                ) : (
                  detail.events.map((ev, i) => (
                    <tr key={i}>
                      <td>
                        <Link to={`/checks/${ev.checkId}`}>{checkName(ev.checkId)}</Link>
                      </td>
                      <td>
                        <SeverityBadge severity={ev.severity} />
                      </td>
                      <td className="num">
                        {int(ev.startFrame)} to {int(ev.endFrame)}
                      </td>
                      <td className="num">
                        {num(ev.startFrame / detail.fps, 2)} to {num(ev.endFrame / detail.fps, 2)} s
                      </td>
                      <td>{ev.label}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          }
        >
          <EventTimeline detail={detail} checkName={checkName} />
        </ChartFrame>
      </Section>

      {detail.keyframes.length > 0 ? (
        <Section
          id="keyframes"
          title={`Keyframes (${int(detail.keyframes.length)})`}
          intro="Privacy-screened keyframes. Projected hand overlays draw the left hand in blue and the right hand in amber."
        >
          <div className="frame-grid">
            {detail.keyframes.map((kf, i) => (
              <figure className="frame-card" key={`${kf.frame}-${i}`}>
                <div className="frame-card__media">
                  <img src={dataUrl(kf.image)} alt={kf.caption} loading="lazy" />
                </div>
                <figcaption className="frame-card__body">
                  <div className="frame-card__meta">
                    <span>frame {int(kf.frame)}</span>
                    <span>·</span>
                    <span>{num(kf.t, 2)} s</span>
                    <span className="badge badge--plain">{kf.overlay ? "Overlay" : "Raw frame"}</span>
                    {kf.checkId ? (
                      <Link to={`/checks/${kf.checkId}`} className="chip chip--link">
                        {kf.checkId}
                      </Link>
                    ) : null}
                  </div>
                  <div className="frame-card__caption">{kf.caption}</div>
                </figcaption>
              </figure>
            ))}
          </div>
        </Section>
      ) : null}

      <Section id="signals" title="Signals and head trajectory">
        <div className="split-grid">
          <ChartFrame
            title="Synchronized kinematic series"
            subtitle="Hover or use left and right arrow keys to inspect a single timestamp"
            legend={
              <Legend>
                <LegendItem color={HAND_COLOR.left} shape="line">
                  Left hand
                </LegendItem>
                <LegendItem color={HAND_COLOR.right} shape="line">
                  Right hand
                </LegendItem>
              </Legend>
            }
            table={
              <table>
                <thead>
                  <tr>
                    <th>Series</th>
                    <th className="num">Peak value</th>
                    <th>Unit</th>
                  </tr>
                </thead>
                <tbody>
                  {panels.flatMap((p) =>
                    p.series.map((s) => {
                      const peak = s.values.length ? Math.max(...s.values) : NaN;
                      const fmt = p.format ?? ((v: number) => num(v, 2));
                      return (
                        <tr key={`${p.id}-${s.key}`}>
                          <td>
                            {p.title} ({s.label})
                          </td>
                          <td className="num">{fmt(peak)}</td>
                          <td>{p.unit}</td>
                        </tr>
                      );
                    }),
                  )}
                </tbody>
              </table>
            }
          >
            <SeriesPanels t={detail.series.t} panels={panels} bands={bands} ariaLabel={`Kinematic series for episode ${row.id}`} />
          </ChartFrame>

          <ChartFrame
            title="Top-down head path"
            subtitle="Equal scale in x and y metres. Open circle is start, filled circle is end."
            table={
              <table>
                <thead>
                  <tr>
                    <th>Measure</th>
                    <th className="num">Value</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Samples</td>
                    <td className="num">{int(detail.headPathXY.length)}</td>
                  </tr>
                  <tr>
                    <td>Span in x</td>
                    <td className="num">{num(spanX, 3)} m</td>
                  </tr>
                  <tr>
                    <td>Span in y</td>
                    <td className="num">{num(spanY, 3)} m</td>
                  </tr>
                </tbody>
              </table>
            }
          >
            <HeadPath points={detail.headPathXY} height={300} />
          </ChartFrame>
        </div>
      </Section>
    </>
  );
}

export default function EpisodeDetailPage({ params }: { params: Record<string, string> }) {
  const episodesP = loadEpisodes();
  const checksP = loadChecks();

  const episodes = use(episodesP);
  const checks = use(checksP);

  const checkById = new Map(checks.map((c) => [c.id, c]));
  const row = episodes.find((e) => e.id === params.id);

  if (!row) {
    return (
      <>
        <Crumbs items={[{ label: "Ship report", to: "/" }, { label: "Episodes", to: "/episodes" }, { label: params.id ?? "Unknown" }]} />
        <PageHeader title="Episode not found" lead={`Episode "${params.id}" is not in the analyzed sample of ${int(episodes.length)} episodes.`} />
        <Link to="/episodes" className="btn">
          Back to episode list
        </Link>
      </>
    );
  }

  return (
    <>
      <Crumbs items={[{ label: "Ship report", to: "/" }, { label: "Episodes", to: "/episodes" }, { label: row.id }]} />

      <PageHeader
        eyebrow={
          <>
            <span>{capital(row.generation)}</span>
            <span>·</span>
            <span>{row.prefix}</span>
            <span>·</span>
            <span>{row.sampleGroup}</span>
          </>
        }
        title={<span className="mono">{row.id}</span>}
        lead={
          row.flags.length > 0
            ? `Flagged by ${int(row.flags.length)} gate or verifier rule${row.flags.length === 1 ? "" : "s"}.`
            : "Passed every gate and verifier check."
        }
      >
        <div className="page-header__actions">
          {row.explorerUrl ? (
            <ExternalLink href={row.explorerUrl} className="btn btn--primary btn--small">
              Open in Egoverse Explorer
            </ExternalLink>
          ) : null}
          <Link to="/episodes" className="btn btn--small">
            All episodes
          </Link>
        </div>
      </PageHeader>

      <Section id="metadata" title="Episode summary">
        <Facts
          items={[
            ["Generation", capital(row.generation)],
            ["Prefix", row.prefix],
            ["Database status", row.active === true ? "Active" : row.active === false ? "Not active" : "Unknown"],
            ["Random active batch", row.inRandomActiveBatch ? "Included" : "No"],
            ["Length", `${seconds(row.seconds)} (${int(row.frames)} frames)`],
            ["Task label", row.task ?? "Not populated in sample"],
            ["Licence", row.license ?? "Not specified"],
            [
              "Gate and verifier flags",
              row.flags.length > 0 ? (
                <div className="chip-list">
                  {row.flags.map((f) => (
                    <Chip key={f} to={`/checks/${f}`}>
                      {checkById.get(f)?.name ?? f}
                    </Chip>
                  ))}
                </div>
              ) : (
                "None"
              ),
            ],
            [
              "Monitor candidates",
              row.monitors.length > 0 ? (
                <div className="chip-list">
                  {row.monitors.map((m) => (
                    <Chip key={m} to={`/checks/${m}`}>
                      {checkById.get(m)?.name ?? m}
                    </Chip>
                  ))}
                </div>
              ) : (
                "None"
              ),
            ],
          ]}
        />
      </Section>

      {row.hasDetail ? (
        <EpisodeDetailBody row={row} checkById={checkById} />
      ) : (
        <Section id="no-detail" title="Inspector series">
          <p className="empty-note">
            Downsampled time series and keyframes are published for flagged and highlighted episodes. Summary metrics for this episode appear below.
          </p>
        </Section>
      )}

      {row.meckaQa ? (
        <Section
          id="mecka-qa"
          title="Stored Mecka QA block"
          intro="Values stored in zarr.attrs['qa'] on this mono episode and how each field relates to the ship gate."
        >
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Field</th>
                  <th className="num">Stored value</th>
                  <th>Gate comparison</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(row.meckaQa).map(([field, val]) => {
                  const view = QA_FIELD_VIEW[field];
                  return (
                    <tr key={field}>
                      <td>
                        <code>{field}</code>
                      </td>
                      <td className="num mono">{Number.isInteger(val) ? int(val) : num(val, 4)}</td>
                      <td>
                        {view ? (
                          <>
                            {view.checkId ? (
                              <>
                                <Link to={`/checks/${view.checkId}`}>{checkById.get(view.checkId)?.name ?? view.checkId}</Link>{" "}
                              </>
                            ) : null}
                            <span className="muted">{view.note}</span>
                          </>
                        ) : (
                          <span className="muted">Stored QA field</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}

      <Section id="metrics" title="All computed metrics">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                <th>Key</th>
                <th className="num">Value</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(row.metrics).map(([k, v]) => {
                const info = metricLabel(k);
                return (
                  <tr key={k}>
                    <td>{info.label}</td>
                    <td>
                      <code>{k}</code>
                    </td>
                    <td className="num">{v === null ? "n/a" : info.format(v)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
