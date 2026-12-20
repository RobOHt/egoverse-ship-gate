import { use, useMemo, useState } from "react";
import { Link } from "../app/router";
import { ChartFrame } from "../components/chart/core";
import { IntervalChart } from "../components/chart/IntervalChart";
import {
  CopyButton,
  DecisionBadge,
  Facts,
  PageHeader,
  Section,
  SeverityBadge,
  Stat,
} from "../components/ui";
import { loadBatch, loadChecks } from "../data/load";
import { batchDenominators, evaluateBatch, limitToShip, planSampleSizes } from "../lib/decision";
import { int, ofN, pct, pct0, pctRange } from "../lib/format";
import { decide, flipProbabilityExact, sampleSizeFor, shipThreshold } from "../lib/stats";

const CONFIDENCE_OPTIONS = [0.8, 0.9, 0.95, 0.99] as const;

export default function SpecPage() {
  const batchP = loadBatch();
  const checksP = loadChecks();

  const batch = use(batchP);
  const checks = use(checksP);

  const checkById = new Map(checks.map((c) => [c.id, c]));
  const denoms = useMemo(() => batchDenominators(batch), [batch]);

  const [maxRate, setMaxRate] = useState(batch.spec.maxCriticalRate);
  const [confidence, setConfidence] = useState(batch.spec.confidence);
  const [hypFlagged, setHypFlagged] = useState(batch.before.flagged);
  const [customTrueRate, setCustomTrueRate] = useState(
    batch.stability.sampleSizes[1]?.trueRate ?? batch.spec.maxCriticalRate / 2,
  );

  const evalRes = useMemo(() => evaluateBatch(batch, maxRate, confidence), [batch, maxRate, confidence]);
  const hypRes = useMemo(() => decide(hypFlagged, denoms.before, maxRate, confidence), [hypFlagged, denoms.before, maxRate, confidence]);
  const hypFlip = useMemo(
    () => flipProbabilityExact(hypFlagged, denoms.before, maxRate, confidence),
    [hypFlagged, denoms.before, maxRate, confidence],
  );
  const maxShippableCount = useMemo(() => shipThreshold(denoms.before, maxRate, confidence), [denoms.before, maxRate, confidence]);
  const neededLimit = useMemo(() => limitToShip(hypFlagged, denoms.before, confidence), [hypFlagged, denoms.before, confidence]);

  const trueRates = batch.stability.sampleSizes.map((s) => s.trueRate);
  const planned = useMemo(() => planSampleSizes(trueRates, maxRate, confidence), [trueRates, maxRate, confidence]);
  const customN = useMemo(() => sampleSizeFor(customTrueRate, maxRate, confidence), [customTrueRate, maxRate, confidence]);

  const isModified =
    Math.abs(maxRate - batch.spec.maxCriticalRate) > 1e-9 ||
    Math.abs(confidence - batch.spec.confidence) > 1e-9 ||
    hypFlagged !== batch.before.flagged;

  const sliderMaxFlagged = Math.min(denoms.before, Math.max(30, batch.before.flagged * 2));

  const chartRows = [
    {
      id: "hypothetical",
      label: <span>Interactive count ({ofN(hypFlagged, denoms.before)})</span>,
      text: `Interactive count (${ofN(hypFlagged, denoms.before)})`,
      rate: hypRes.interval.rate,
      ciLow: hypRes.interval.ciLow,
      ciHigh: hypRes.interval.ciHigh,
      upper: hypRes.upperBound,
      color: hypRes.decision === "ship" ? "var(--good)" : "var(--critical)",
      note: `Call ${hypRes.decision}, flip probability ${pct(hypFlip)}`,
    },
    {
      id: "published-before",
      label: <span>Batch before ({ofN(batch.before.flagged, denoms.before)})</span>,
      text: `Batch before (${ofN(batch.before.flagged, denoms.before)})`,
      rate: evalRes.before.interval.rate,
      ciLow: evalRes.before.interval.ciLow,
      ciHigh: evalRes.before.interval.ciHigh,
      upper: evalRes.before.upperBound,
      color: evalRes.before.decision === "ship" ? "var(--good)" : "var(--critical)",
      note: `Call ${evalRes.before.decision}`,
    },
    {
      id: "published-after",
      label: <span>Batch after ({ofN(batch.after.flagged, denoms.after)})</span>,
      text: `Batch after (${ofN(batch.after.flagged, denoms.after)})`,
      rate: evalRes.after.interval.rate,
      ciLow: evalRes.after.interval.ciLow,
      ciHigh: evalRes.after.interval.ciHigh,
      upper: evalRes.after.upperBound,
      color: evalRes.after.decision === "ship" ? "var(--good)" : "var(--critical)",
      note: `Call ${evalRes.after.decision}`,
    },
  ];

  return (
    <>
      <PageHeader
        eyebrow={`Ship policy · ${batch.spec.id} ${batch.spec.version}`}
        title="Ship spec and sensitivity"
        lead={`A batch ships only when the ${batch.spec.method} at ${pct0(batch.spec.confidence)} confidence sits at or below ${pct(batch.spec.maxCriticalRate)}. Adjust the policy thresholds or flagged count below to test how the decision behaves.`}
      />

      <Section
        id="interactive"
        title="Interactive decision sensitivity"
        intro="All values recompute directly in the browser from the exact Wilson score formula."
        aside={
          isModified ? (
            <button
              type="button"
              className="btn btn--small"
              onClick={() => {
                setMaxRate(batch.spec.maxCriticalRate);
                setConfidence(batch.spec.confidence);
                setHypFlagged(batch.before.flagged);
              }}
            >
              Reset to published spec
            </button>
          ) : null
        }
      >
        <div className="slider-grid">
          <div className="slider-card">
            <div className="slider-card__top">
              <label htmlFor="spec-max-rate" className="slider-card__label">
                Max critical rate limit
              </label>
              <span className="slider-card__val" data-testid="spec-max-rate-val">
                {pct(maxRate)}
              </span>
            </div>
            <input
              id="spec-max-rate"
              type="range"
              min={0.01}
              max={0.25}
              step={0.005}
              value={maxRate}
              onChange={(e) => setMaxRate(Number(e.target.value))}
            />
            <div className="slider-card__hint">Published spec uses {pct(batch.spec.maxCriticalRate)}.</div>
          </div>

          <div className="slider-card">
            <div className="slider-card__top">
              <label htmlFor="spec-confidence" className="slider-card__label">
                One-sided confidence
              </label>
              <span className="slider-card__val" data-testid="spec-confidence-val">
                {pct0(confidence)}
              </span>
            </div>
            <div className="segmented" style={{ marginTop: "0.35rem" }}>
              {CONFIDENCE_OPTIONS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`btn btn--small${Math.abs(confidence - c) < 1e-6 ? " btn--active" : ""}`}
                  onClick={() => setConfidence(c)}
                >
                  {pct0(c)}
                </button>
              ))}
            </div>
            <div className="slider-card__hint">Published spec uses {pct0(batch.spec.confidence)}.</div>
          </div>

          <div className="slider-card">
            <div className="slider-card__top">
              <label htmlFor="spec-flagged" className="slider-card__label">
                Hypothetical flagged in n = {int(denoms.before)}
              </label>
              <span className="slider-card__val" data-testid="spec-flagged-val">
                {int(hypFlagged)} ({pct(hypFlagged / denoms.before)})
              </span>
            </div>
            <input
              id="spec-flagged"
              type="range"
              min={0}
              max={sliderMaxFlagged}
              step={1}
              value={hypFlagged}
              onChange={(e) => setHypFlagged(Number(e.target.value))}
            />
            <div className="slider-card__hint">
              {maxShippableCount >= 0
                ? `At most ${int(maxShippableCount)} flagged episodes can ship under this limit.`
                : "Even 0 flagged episodes cannot clear this limit at this batch size."}
            </div>
          </div>
        </div>

        <div className="stat-grid" style={{ marginBottom: "1rem" }}>
          <Stat
            label="Interactive verdict"
            value={
              <span data-testid="spec-live-decision">
                <DecisionBadge decision={hypRes.decision} />
              </span>
            }
            detail={`Count ${ofN(hypFlagged, denoms.before)}`}
          />
          <Stat
            label={`One-sided ${pct0(confidence)} upper bound`}
            value={<span data-testid="spec-live-upper">{pct(hypRes.upperBound)}</span>}
            detail={`Limit ${pct(maxRate)} (needs at least ${pct(neededLimit)} to ship)`}
          />
          <Stat
            label="Observed 95% Wilson CI"
            value={pct(hypRes.interval.rate)}
            detail={pctRange(hypRes.interval.ciLow, hypRes.interval.ciHigh)}
          />
          <Stat
            label="Exact resampling flip risk"
            value={pct(hypFlip)}
            detail="Probability a redraw flips the call"
          />
        </div>

        <ChartFrame
          title="Decision comparison against active limit"
          subtitle={`One-sided ${pct0(confidence)} Wilson upper bounds compared to ${pct(maxRate)}`}
          table={
            <table>
              <thead>
                <tr>
                  <th>Scenario</th>
                  <th className="num">Rate</th>
                  <th className="num">95% CI</th>
                  <th className="num">Upper bound</th>
                  <th>Verdict</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Interactive count ({ofN(hypFlagged, denoms.before)})</td>
                  <td className="num">{pct(hypRes.interval.rate)}</td>
                  <td className="num">{pctRange(hypRes.interval.ciLow, hypRes.interval.ciHigh)}</td>
                  <td className="num">{pct(hypRes.upperBound)}</td>
                  <td>
                    <DecisionBadge decision={hypRes.decision} />
                  </td>
                </tr>
                <tr>
                  <td>Batch before ({ofN(batch.before.flagged, denoms.before)})</td>
                  <td className="num">{pct(evalRes.before.interval.rate)}</td>
                  <td className="num">{pctRange(evalRes.before.interval.ciLow, evalRes.before.interval.ciHigh)}</td>
                  <td className="num">{pct(evalRes.before.upperBound)}</td>
                  <td>
                    <DecisionBadge decision={evalRes.before.decision} />
                  </td>
                </tr>
                <tr>
                  <td>Batch after ({ofN(batch.after.flagged, denoms.after)})</td>
                  <td className="num">{pct(evalRes.after.interval.rate)}</td>
                  <td className="num">{pctRange(evalRes.after.interval.ciLow, evalRes.after.interval.ciHigh)}</td>
                  <td className="num">{pct(evalRes.after.upperBound)}</td>
                  <td>
                    <DecisionBadge decision={evalRes.after.decision} />
                  </td>
                </tr>
              </tbody>
            </table>
          }
        >
          <IntervalChart
            rows={chartRows}
            limit={{ value: maxRate, label: `Limit ${pct(maxRate)}` }}
            upperLabel={`one-sided ${pct0(confidence)} upper bound`}
            ariaLabel="Decision comparison against active limit"
          />
        </ChartFrame>
      </Section>

      <Section
        id="planning"
        title="Sample-size planning"
        intro="Smallest batch size n at which a true defect rate p is expected to clear the active limit under the one-sided Wilson upper bound."
      >
        <div className="two-col">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="num">True critical rate p</th>
                  <th className="num">Required n (active policy)</th>
                  <th className="num">Published spec n</th>
                </tr>
              </thead>
              <tbody>
                {planned.map((row, idx) => (
                  <tr key={row.trueRate}>
                    <td className="num">{pct(row.trueRate)}</td>
                    <td className="num">
                      <strong>{Number.isFinite(row.n) ? int(row.n) : "Not achievable"}</strong>
                    </td>
                    <td className="num">{int(batch.stability.sampleSizes[idx]?.n ?? NaN)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="slider-card">
            <div className="slider-card__top">
              <label htmlFor="plan-true-rate" className="slider-card__label">
                Custom true defect rate p
              </label>
              <span className="slider-card__val">{pct(customTrueRate)}</span>
            </div>
            <input
              id="plan-true-rate"
              type="range"
              min={0.005}
              max={0.2}
              step={0.005}
              value={customTrueRate}
              onChange={(e) => setCustomTrueRate(Number(e.target.value))}
            />
            <div style={{ marginTop: "0.75rem" }}>
              <div className="stat__label">Minimum episodes needed to ship</div>
              <div className="stat__value">{Number.isFinite(customN) ? int(customN) : "Not achievable"}</div>
              <div className="stat__detail">
                {customTrueRate >= maxRate
                  ? `True rate ${pct(customTrueRate)} meets or exceeds the ${pct(maxRate)} limit.`
                  : `At p = ${pct(customTrueRate)}, expected upper bound clears ${pct(maxRate)} at ${pct0(confidence)} confidence once n reaches ${int(customN)}.`}
              </div>
            </div>
          </div>
        </div>
      </Section>

      <Section id="rules" title="Rules enforced by the spec">
        <div className="two-col">
          <div className="card">
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.65rem" }}>
              <h3 style={{ fontSize: "0.95rem" }}>Critical rules ({int(batch.spec.criticalRules.length)})</h3>
              <SeverityBadge severity="critical" />
            </div>
            <ul className="plain-list">
              {batch.spec.criticalRules.map((id) => (
                <li key={id}>
                  <Link to={`/checks/${id}`}>{checkById.get(id)?.name ?? id}</Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="card">
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.65rem" }}>
              <h3 style={{ fontSize: "0.95rem" }}>Major rules ({int(batch.spec.majorRules.length)})</h3>
              <SeverityBadge severity="major" />
            </div>
            <ul className="plain-list">
              {batch.spec.majorRules.map((id) => (
                <li key={id}>
                  <Link to={`/checks/${id}`}>{checkById.get(id)?.name ?? id}</Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      <Section
        id="yaml"
        title="Verbatim ship spec YAML"
        aside={<CopyButton text={batch.spec.text} label="Copy YAML" />}
      >
        <Facts
          items={[
            ["Spec id", <code>{batch.spec.id}</code>],
            ["Version", <code>{batch.spec.version}</code>],
            ["Decision method", batch.spec.method],
            ["Bootstrap resamples", int(batch.stability.bootstrapReps)],
          ]}
        />
        <pre style={{ marginTop: "0.85rem" }}>
          <code>{batch.spec.text}</code>
        </pre>
      </Section>
    </>
  );
}
