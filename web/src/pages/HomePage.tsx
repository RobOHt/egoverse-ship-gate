import { use } from "react";
import { Link } from "../app/router";
import { BarChart } from "../components/chart/BarChart";
import { ChartFrame, Legend, LegendItem } from "../components/chart/core";
import { IntervalChart } from "../components/chart/IntervalChart";
import { SplitBar } from "../components/chart/Mini";
import {
  DecisionBadge,
  DispositionBadge,
  PageHeader,
  Section,
  SeverityBadge,
  Stat,
} from "../components/ui";
import { loadBatch, loadChecks, loadFunnel, loadMeta } from "../data/load";
import { batchDenominators } from "../lib/decision";
import { hours, int, interval, methodLabel, ofN, pct, pct0, pctRange } from "../lib/format";

export default function HomePage() {
  const metaP = loadMeta();
  const batchP = loadBatch();
  const funnelP = loadFunnel();
  const checksP = loadChecks();

  const meta = use(metaP);
  const batch = use(batchP);
  const funnel = use(funnelP);
  const checks = use(checksP);

  const checkById = new Map(checks.map((c) => [c.id, c]));
  const denoms = batchDenominators(batch);
  const criticalSet = new Set(batch.spec.criticalRules);

  const shipRows = [
    {
      id: "before",
      label: <span>Before dispositions</span>,
      text: "Before dispositions",
      rate: batch.before.interval.rate,
      ciLow: batch.before.interval.ciLow,
      ciHigh: batch.before.interval.ciHigh,
      upper: batch.before.upperBound,
      color: batch.before.decision === "ship" ? "var(--good)" : "var(--critical)",
      note: `${ofN(batch.before.flagged, denoms.before)} episodes flagged by a critical rule`,
    },
    {
      id: "after",
      label: <span>After dispositions</span>,
      text: "After dispositions",
      rate: batch.after.interval.rate,
      ciLow: batch.after.interval.ciLow,
      ciHigh: batch.after.interval.ciHigh,
      upper: batch.after.upperBound,
      color: batch.after.decision === "ship" ? "var(--good)" : "var(--critical)",
      note: `${ofN(batch.after.flagged, denoms.after)} remaining episodes still failing`,
    },
  ];

  const trimmedHours = Math.max(0, batch.hours - batch.after.hoursShippable - batch.after.hoursHeld);
  const funnelRows = funnel.stages.map((s, idx) => ({
    id: s.id,
    label: s.label,
    value: s.hours,
    ciLow: s.ciLow,
    ciHigh: s.ciHigh,
    color: idx === funnel.stages.length - 1 ? "var(--good)" : "var(--series-1)",
    detail: s.note,
  }));

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <span>Independent demo</span>
            <span>·</span>
            <span>{meta.dataset.name}</span>
            <span>·</span>
            <span>{meta.dataset.lab}</span>
          </>
        }
        title="EgoVerse Ship Gate"
        lead={`A ship or no-ship quality gate run on ${int(meta.sample.total)} of Mecka's public ${meta.dataset.name} episodes (${int(meta.sample.byGeneration.current ?? 0)} current, ${int(meta.sample.byGeneration.mono ?? 0)} mono, and ${int(meta.sample.byGeneration.legacy ?? 0)} legacy). This demo is independent and not affiliated with Mecka AI or the EgoVerse consortium.`}
      >
        <div className="page-header__actions">
          <Link to="/checks" className="btn btn--primary">
            Inspect all {int(checks.length)} checks
          </Link>
          <Link to="/episodes" className="btn">
            Browse {int(meta.sample.total)} episodes
          </Link>
          <Link to="/audit" className="btn">
            Open blinded audit
          </Link>
          <Link to="/spec" className="btn">
            Interactive ship spec
          </Link>
        </div>
      </PageHeader>

      <Section
        id="headlines"
        title="Three results that look perfect, and what they hide"
        intro="Standard summary metrics pass on Mecka's public EgoVerse episodes while concrete trajectory and visibility defects pass underneath."
      >
        <div className="headline-grid">
          {meta.headlines.map((h) => (
            <article className="headline-card" key={h.id}>
              <div className="headline-card__top">
                <div className="headline-card__kicker">{h.looksPerfect}</div>
                <div className="headline-card__perfect">{h.looksPerfectValue}</div>
                <div className="headline-card__source">{h.source}</div>
              </div>
              <div className="headline-card__bottom">
                <div className="headline-card__reality-val">{h.realityValue}</div>
                <p className="headline-card__reality">{h.reality}</p>
                <div className="headline-card__links">
                  <Link to={`/checks/${h.checkId}`}>Inspect check</Link>
                  {h.exampleEpisodeId ? <Link to={`/episodes/${h.exampleEpisodeId}`}>Example episode</Link> : null}
                </div>
              </div>
            </article>
          ))}
        </div>
      </Section>

      <Section
        id="ship-call"
        title={`Random active batch ship call (${batch.batchId})`}
        intro={batch.description}
        aside={
          <Link to="/spec" className="btn btn--small">
            Adjust spec and sample size
          </Link>
        }
      >
        <div className="ship-compare">
          <div className="ship-card">
            <div className="ship-card__head">
              <div className="ship-card__title">Before dispositions</div>
              <DecisionBadge decision={batch.before.decision} large />
            </div>
            <div className="ship-card__rate">{pct(batch.before.interval.rate)}</div>
            <div className="ship-card__meta">
              {ofN(batch.before.flagged, denoms.before)} episodes flagged by a critical rule ({pctRange(batch.before.interval.ciLow, batch.before.interval.ciHigh)}{" "}
              {methodLabel(batch.before.interval.method)} 95% CI).
            </div>
            <div className="ship-card__meta">
              One-sided {pct0(batch.spec.confidence)} upper bound is <strong>{pct(batch.before.upperBound)}</strong> against the{" "}
              <strong>{pct(batch.spec.maxCriticalRate)}</strong> limit.
            </div>
          </div>

          <div className="ship-card">
            <div className="ship-card__head">
              <div className="ship-card__title">After dispositions</div>
              <DecisionBadge decision={batch.after.decision} large />
            </div>
            <div className="ship-card__rate">{pct(batch.after.interval.rate)}</div>
            <div className="ship-card__meta">
              {ofN(batch.after.flagged, denoms.after)} remaining episodes still failing ({pctRange(batch.after.interval.ciLow, batch.after.interval.ciHigh)}{" "}
              {methodLabel(batch.after.interval.method)} 95% CI).
            </div>
            <div className="ship-card__meta">
              One-sided {pct0(batch.spec.confidence)} upper bound is <strong>{pct(batch.after.upperBound)}</strong>.{" "}
              <strong>{hours(batch.after.hoursShippable)}</strong> shippable ({pct(batch.after.hoursShippable / batch.hours)}) and{" "}
              <strong>{hours(batch.after.hoursHeld)}</strong> held.
            </div>
          </div>
        </div>

        <ChartFrame
          title="Critical-episode rate before and after dispositions"
          subtitle={`Batch of ${int(batch.n)} active episodes (${hours(batch.hours)}) evaluated against spec ${batch.spec.id} ${batch.spec.version}`}
          legend={
            <Legend>
              <LegendItem color="var(--critical)" shape="dot">
                No ship
              </LegendItem>
              <LegendItem color="var(--good)" shape="dot">
                Ship
              </LegendItem>
              <LegendItem color="var(--ink)" shape="line">
                95% Wilson interval
              </LegendItem>
            </Legend>
          }
          caption={`Triangles mark the one-sided ${pct0(batch.spec.confidence)} Wilson upper bound used by the ship rule. The dashed line marks the ${pct(batch.spec.maxCriticalRate)} limit.`}
          table={
            <table>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th className="num">Flagged</th>
                  <th className="num">Denominator</th>
                  <th className="num">Rate</th>
                  <th className="num">95% CI</th>
                  <th className="num">One-sided upper bound</th>
                  <th>Call</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Before dispositions</td>
                  <td className="num">{int(batch.before.flagged)}</td>
                  <td className="num">{int(denoms.before)}</td>
                  <td className="num">{pct(batch.before.interval.rate)}</td>
                  <td className="num">{pctRange(batch.before.interval.ciLow, batch.before.interval.ciHigh)}</td>
                  <td className="num">{pct(batch.before.upperBound)}</td>
                  <td>
                    <DecisionBadge decision={batch.before.decision} />
                  </td>
                </tr>
                <tr>
                  <td>After dispositions</td>
                  <td className="num">{int(batch.after.flagged)}</td>
                  <td className="num">{int(denoms.after)}</td>
                  <td className="num">{pct(batch.after.interval.rate)}</td>
                  <td className="num">{pctRange(batch.after.interval.ciLow, batch.after.interval.ciHigh)}</td>
                  <td className="num">{pct(batch.after.upperBound)}</td>
                  <td>
                    <DecisionBadge decision={batch.after.decision} />
                  </td>
                </tr>
              </tbody>
            </table>
          }
        >
          <IntervalChart
            rows={shipRows}
            limit={{ value: batch.spec.maxCriticalRate, label: `Limit ${pct(batch.spec.maxCriticalRate)}` }}
            upperLabel={`one-sided ${pct0(batch.spec.confidence)} upper bound`}
            ariaLabel="Critical-episode rate before and after dispositions"
          />
        </ChartFrame>

        <div className="two-col" style={{ marginTop: "1rem" }}>
          <div className="card">
            <h3 style={{ fontSize: "0.98rem", marginBottom: "0.65rem" }}>Flagged episodes by rule</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Check</th>
                    <th>Severity</th>
                    <th className="num">Flagged</th>
                  </tr>
                </thead>
                <tbody>
                  {batch.before.byRule.map((r) => {
                    const c = checkById.get(r.checkId);
                    return (
                      <tr key={r.checkId}>
                        <td>
                          <Link to={`/checks/${r.checkId}`}>{c?.name ?? r.checkId}</Link>
                        </td>
                        <td>
                          <SeverityBadge severity={c?.severity ?? (criticalSet.has(r.checkId) ? "critical" : "major")} />
                        </td>
                        <td className="num">{int(r.flagged)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted" style={{ fontSize: "0.8rem", marginTop: "0.6rem" }}>
              Episodes can fail more than one rule. Major rules are reported and reviewed without blocking shipment.
            </p>
          </div>

          <div className="card">
            <h3 style={{ fontSize: "0.98rem", marginBottom: "0.65rem" }}>Dispositions and recovery</h3>
            <SplitBar
              label="Batch hours after dispositions"
              parts={[
                { id: "shippable", label: "Shippable", value: batch.after.hoursShippable, color: "var(--good)" },
                { id: "held", label: "Held", value: batch.after.hoursHeld, color: "var(--warning)" },
                { id: "trimmed", label: "Trimmed or dropped", value: trimmedHours, color: "var(--critical)" },
              ]}
            />
            <div className="stat-grid" style={{ marginTop: "0.85rem", marginBottom: "0.85rem" }}>
              <Stat
                label="Shippable hours"
                value={hours(batch.after.hoursShippable)}
                detail={`${pct(batch.after.hoursShippable / batch.hours)} of ${hours(batch.hours)}`}
              />
              <Stat
                label="Bootstrap flip risk"
                value={pct(batch.stability.flipProbability)}
                detail={`${int(batch.stability.bootstrapReps)} resamples`}
              />
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Check</th>
                    <th>Action</th>
                    <th className="num">Episodes</th>
                    <th className="num">Removed</th>
                  </tr>
                </thead>
                <tbody>
                  {batch.dispositions
                    .filter((d) => d.episodes > 0)
                    .map((d) => (
                      <tr key={d.checkId}>
                        <td>
                          <Link to={`/checks/${d.checkId}`}>{checkById.get(d.checkId)?.name ?? d.checkId}</Link>
                        </td>
                        <td>
                          <DispositionBadge disposition={d.action} />
                        </td>
                        <td className="num">{int(d.episodes)}</td>
                        <td className="num">{hours(d.hoursRemoved)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </Section>

      <Section
        id="hours-summary"
        title="Recorded hours funnel"
        intro="Where hours drop between bucket upload, episode processing, active database registration, and passing the ship gate."
        aside={
          <Link to="/hours" className="btn btn--small">
            Full loss accounting
          </Link>
        }
      >
        <ChartFrame
          title="Mecka EgoVerse hours by pipeline stage"
          subtitle="Point estimates with 95% bootstrap intervals where hours are estimated from random draws"
          table={
            <table>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th className="num">Hours</th>
                  <th className="num">95% CI</th>
                  <th className="num">Episodes</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {funnel.stages.map((s) => (
                  <tr key={s.id}>
                    <td>{s.label}</td>
                    <td className="num">{hours(s.hours)}</td>
                    <td className="num">{s.ciLow !== undefined && s.ciHigh !== undefined ? `${hours(s.ciLow)} to ${hours(s.ciHigh)}` : "Exact"}</td>
                    <td className="num">{s.episodes !== undefined ? int(s.episodes) : "n/a"}</td>
                    <td>{s.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          <BarChart rows={funnelRows} format={hours} ariaLabel="Mecka EgoVerse hours by pipeline stage" intervalLabel="95% CI" />
        </ChartFrame>
      </Section>

      <Section id="quick-links" title="Explore the evidence">
        <div className="stat-grid">
          <Stat
            label="Checks documented"
            value={int(checks.length)}
            detail={<Link to="/checks">Rules, thresholds, and Mecka QA reproduction</Link>}
          />
          <Stat
            label="Sampled episodes"
            value={int(meta.sample.total)}
            detail={<Link to="/episodes">{int(meta.sample.activeInDb)} active in the EgoVerse database</Link>}
          />
          <Stat
            label="Random active batch"
            value={int(meta.sample.randomActiveBatch)}
            detail={<Link to="/episodes?batch=1">Filter to the batch episodes</Link>}
          />
          <Stat
            label="Planted-defect benchmark"
            value={interval(batch.before.interval)}
            detail={<Link to="/benchmark">Frozen recall floors and McNemar tests</Link>}
          />
        </div>
      </Section>
    </>
  );
}
