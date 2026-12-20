import { use } from "react";
import { Link } from "../app/router";
import { ChartFrame, GENERATION_COLOR, Legend, LegendItem } from "../components/chart/core";
import { IntervalChart } from "../components/chart/IntervalChart";
import { RecallPanel, type RecallSeries } from "../components/chart/RecallPanel";
import {
  Crumbs,
  DispositionBadge,
  ExternalLink,
  Facts,
  KindBadge,
  PageHeader,
  Section,
  SeverityBadge,
  Stat,
  dispositionText,
  sourceUrl,
} from "../components/ui";
import { loadChecks, loadEpisodes } from "../data/load";
import { GENERATIONS } from "../data/validate";
import { capital, int, kappa, methodLabel, ofN, pct, pctRange, seconds, sizeWithUnit } from "../lib/format";

export default function CheckDetailPage({ params }: { params: Record<string, string> }) {
  const checksP = loadChecks();
  const episodesP = loadEpisodes();

  const checks = use(checksP);
  const episodes = use(episodesP);

  const check = checks.find((c) => c.id === params.id);
  if (!check) {
    return (
      <>
        <Crumbs items={[{ label: "Ship report", to: "/" }, { label: "Checks", to: "/checks" }, { label: params.id ?? "Unknown" }]} />
        <PageHeader title="Check not found" lead={`No check with id "${params.id}" exists in this dataset.`} />
        <Link to="/checks" className="btn">
          Back to all checks
        </Link>
      </>
    );
  }

  const genRows = GENERATIONS.flatMap((g) => {
    const res = check.results.byGeneration[g];
    if (!res) return [];
    return [
      {
        id: g,
        label: <span>{capital(g)}</span>,
        text: capital(g),
        rate: res.interval.rate,
        ciLow: res.interval.ciLow,
        ciHigh: res.interval.ciHigh,
        color: GENERATION_COLOR[g],
        note: `${ofN(res.flagged, res.episodes)} episodes${res.frameShare !== undefined ? `, ${pct(res.frameShare)} of frames` : ""}`,
        raw: res,
      },
    ];
  });

  const epById = new Map(episodes.map((e) => [e.id, e]));
  const examples = check.exampleEpisodeIds.map((id) => epById.get(id)).filter((e): e is NonNullable<typeof e> => Boolean(e));

  const floorData = check.floor
    ? (() => {
        const sizes = [...new Set(check.floor.points.map((p) => p.size))].sort((a, b) => a - b);
        const unit = check.floor.points[0]?.unit ?? "";
        const gens = [...new Set(check.floor.points.map((p) => p.generation))];
        const series: RecallSeries[] = gens.map((g) => ({
          generation: g,
          points: check.floor!.points
            .filter((p) => p.generation === g)
            .map((p) => ({ size: p.size, recall: p.recall, n: p.n })),
        }));
        return { sizes, unit, series };
      })()
    : null;

  return (
    <>
      <Crumbs items={[{ label: "Ship report", to: "/" }, { label: "Checks", to: "/checks" }, { label: check.name }]} />

      <PageHeader
        eyebrow={
          <>
            <KindBadge kind={check.kind} />
            <SeverityBadge severity={check.severity} />
            <DispositionBadge disposition={check.disposition} />
          </>
        }
        title={check.name}
        lead={check.question}
      >
        <div className="page-header__actions">
          <Link to={`/episodes?flag=${check.id}`} className="btn btn--small">
            Filter episodes by this check
          </Link>
          {check.audit ? (
            <Link to={`/audit?check=${check.id}`} className="btn btn--small">
              Review audited frames
            </Link>
          ) : null}
          <ExternalLink href={sourceUrl(check.implementation)} className="btn btn--small">
            View source
          </ExternalLink>
        </div>
      </PageHeader>

      <Section id="facts" title="Summary">
        <Facts
          items={[
            ["Check id", <code>{check.id}</code>],
            ["Active flagged", int(check.results.activeFlagged)],
            [
              "Random active batch",
              check.results.randomActiveFlagged !== undefined ? int(check.results.randomActiveFlagged) : "n/a",
            ],
            ["Disposition", dispositionText(check.disposition)],
            ["Implementation", <ExternalLink href={sourceUrl(check.implementation)}>{check.implementation}</ExternalLink>],
          ]}
        />
      </Section>

      <Section id="rates" title="Flagged rate by generation">
        <ChartFrame
          title={`${check.name} by pipeline generation`}
          subtitle="Observed episode rates with 95% Wilson intervals"
          legend={
            <Legend>
              {genRows.map((r) => (
                <LegendItem key={r.id} color={r.color} shape="dot">
                  {r.text}
                </LegendItem>
              ))}
            </Legend>
          }
          table={
            <table>
              <thead>
                <tr>
                  <th>Generation</th>
                  <th className="num">Flagged</th>
                  <th className="num">Episodes</th>
                  <th className="num">Rate</th>
                  <th className="num">95% CI</th>
                  <th>Method</th>
                  <th className="num">Frame share</th>
                </tr>
              </thead>
              <tbody>
                {genRows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.text}</td>
                    <td className="num">{int(r.raw.flagged)}</td>
                    <td className="num">{int(r.raw.episodes)}</td>
                    <td className="num">{pct(r.rate)}</td>
                    <td className="num">{pctRange(r.ciLow, r.ciHigh)}</td>
                    <td>{methodLabel(r.raw.interval.method)}</td>
                    <td className="num">{r.raw.frameShare !== undefined ? pct(r.raw.frameShare) : "n/a"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          <IntervalChart rows={genRows} ariaLabel={`${check.name} flagged rate by generation`} />
        </ChartFrame>
      </Section>

      <Section id="specification" title="Rule, rationale, and gaming defense">
        <div className="two-col">
          <div className="card">
            <h3 style={{ fontSize: "0.95rem", marginBottom: "0.4rem" }}>Exact rule</h3>
            <p className="muted" style={{ fontSize: "0.88rem" }}>
              {check.rule}
            </p>
            <h3 style={{ fontSize: "0.95rem", margin: "1rem 0 0.4rem" }}>Disposition</h3>
            <p className="muted" style={{ fontSize: "0.88rem" }}>
              {check.dispositionDetail}
            </p>
          </div>

          <div className="card">
            <h3 style={{ fontSize: "0.95rem", marginBottom: "0.4rem" }}>Why it matters</h3>
            <p className="muted" style={{ fontSize: "0.88rem" }}>
              {check.why}
            </p>
            <h3 style={{ fontSize: "0.95rem", margin: "1rem 0 0.4rem" }}>Gaming risk and defense</h3>
            <p className="muted" style={{ fontSize: "0.88rem" }}>
              {check.gaming}
            </p>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: "1rem" }}>
          <table>
            <thead>
              <tr>
                <th>Parameter</th>
                <th className="num">Value</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(check.params).map(([k, v]) => (
                <tr key={k}>
                  <td>
                    <code>{k}</code>
                  </td>
                  <td className="num mono">{String(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      {check.floor && floorData ? (
        <Section
          id="floor"
          title="Planted-defect detection floor"
          intro={check.floor.summary}
          aside={
            <Link to="/benchmark" className="btn btn--small">
              Full benchmark
            </Link>
          }
        >
          <ChartFrame
            title={`Recall on planted ${check.floor.defectId}`}
            subtitle={`Calibration budget ${check.floor.budget}`}
            legend={
              <Legend>
                {floorData.series.map((s) => (
                  <LegendItem key={s.generation} color={GENERATION_COLOR[s.generation] ?? "var(--accent)"} shape="line">
                    {capital(s.generation)}
                  </LegendItem>
                ))}
              </Legend>
            }
            table={
              <table>
                <thead>
                  <tr>
                    <th>Generation</th>
                    <th className="num">Size</th>
                    <th className="num">Recall</th>
                    <th className="num">Episodes</th>
                  </tr>
                </thead>
                <tbody>
                  {check.floor.points.map((pt, idx) => (
                    <tr key={idx}>
                      <td>{capital(pt.generation)}</td>
                      <td className="num">{sizeWithUnit(pt.size, pt.unit)}</td>
                      <td className="num">{pct(pt.recall)}</td>
                      <td className="num">{int(pt.n)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            }
          >
            <RecallPanel
              title={check.name}
              subtitle={`Budget ${check.floor.budget}`}
              unit={floorData.unit}
              sizes={floorData.sizes}
              series={floorData.series}
              height={210}
            />
          </ChartFrame>
        </Section>
      ) : null}

      {check.audit ? (
        <Section
          id="audit"
          title="Blinded audit precision"
          intro={check.audit.summary}
          aside={
            <Link to={`/audit?check=${check.id}`} className="btn btn--small">
              Open in audit workspace
            </Link>
          }
        >
          <div className="stat-grid">
            <Stat
              label="Precision (consensus)"
              value={pct(check.audit.precision.rate, 0)}
              detail={`${ofN(check.audit.flaggedConfirmed, check.audit.flaggedReviewed)} flagged confirmed`}
            />
            <Stat
              label={`95% ${methodLabel(check.audit.precision.method)} CI`}
              value={pctRange(check.audit.precision.ciLow, check.audit.precision.ciHigh, 0)}
              detail="Exact binomial interval for small n"
            />
            <Stat
              label="Controls with defect"
              value={ofN(check.audit.controlsWithDefect, check.audit.controlsReviewed)}
              detail="Unflagged controls from the same generation"
            />
            {check.audit.agreement ? (
              <Stat
                label="Inter-pass Cohen's kappa"
                value={kappa(check.audit.agreement.kappa)}
                detail={`95% CI ${kappa(check.audit.agreement.ciLow)} to ${kappa(check.audit.agreement.ciHigh)} on ${int(check.audit.agreement.items)} items`}
              />
            ) : null}
          </div>
        </Section>
      ) : null}

      <Section id="examples" title={`Example episodes (${int(examples.length)})`}>
        {examples.length === 0 ? (
          <p className="empty-note">No episodes in this sample were flagged by this check.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Episode</th>
                  <th>Generation</th>
                  <th>Active</th>
                  <th className="num">Duration</th>
                  <th>Flags</th>
                  <th>Links</th>
                </tr>
              </thead>
              <tbody>
                {examples.map((e) => (
                  <tr key={e.id}>
                    <td className="mono">
                      {e.hasDetail ? <Link to={`/episodes/${e.id}`}>{e.id}</Link> : e.id}
                    </td>
                    <td>{capital(e.generation)}</td>
                    <td>{e.active === true ? "Active" : e.active === false ? "Inactive" : "Unknown"}</td>
                    <td className="num">{seconds(e.seconds)}</td>
                    <td>
                      <div className="chip-list">
                        {e.flags.map((f) => (
                          <Link key={f} to={`/checks/${f}`} className="chip chip--link">
                            {f}
                          </Link>
                        ))}
                      </div>
                    </td>
                    <td>
                      <div className="chip-list">
                        {e.hasDetail ? (
                          <Link to={`/episodes/${e.id}`} className="btn btn--small">
                            Inspect
                          </Link>
                        ) : null}
                        {e.explorerUrl ? (
                          <ExternalLink href={e.explorerUrl} className="btn btn--small">
                            Explorer
                          </ExternalLink>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
