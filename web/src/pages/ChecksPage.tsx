import { use } from "react";
import { Link, useQueryParams } from "../app/router";
import { IntervalStrip } from "../components/chart/Mini";
import {
  DispositionBadge,
  Facts,
  KindBadge,
  PageHeader,
  Section,
  SeverityBadge,
} from "../components/ui";
import { loadChecks, loadQaReproduction } from "../data/load";
import { CHECK_KINDS, SEVERITIES } from "../data/validate";
import { capital, hours, int, ofN, pct, pctRange } from "../lib/format";

function formatMaxDiff(v: number): string {
  if (v === 0) return "0";
  if (Math.abs(v) < 1e-6) return v.toExponential(1);
  return String(v);
}

export default function ChecksPage() {
  const checksP = loadChecks();
  const qaP = loadQaReproduction();

  const checks = use(checksP);
  const qa = use(qaP);

  const [query, setQuery] = useQueryParams();
  const kindFilter = query.get("kind") ?? "all";
  const sevFilter = query.get("severity") ?? "all";

  const filtered = checks.filter((c) => {
    if (kindFilter !== "all" && c.kind !== kindFilter) return false;
    if (sevFilter !== "all" && c.severity !== sevFilter) return false;
    return true;
  });

  const maxRate = Math.max(
    0.1,
    ...checks.flatMap((c) => Object.values(c.results.byGeneration).map((g) => g?.interval.ciHigh ?? 0)),
  );

  return (
    <>
      <PageHeader
        eyebrow="Quality rules and baseline"
        title="Checks"
        lead={`All ${int(checks.length)} checks in the ship gate, split into baseline reproduction, critical and major gates, exact stream verifiers, and monitors.`}
      />

      <Section id="check-list" title={`Check catalog (${ofN(filtered.length, checks.length)})`}>
        <div className="toolbar" role="region" aria-label="Filter checks">
          <div className="field">
            <span className="field__label">Kind</span>
            <div className="segmented">
              <button
                type="button"
                className={`btn btn--small${kindFilter === "all" ? " btn--active" : ""}`}
                onClick={() => setQuery({ kind: null })}
              >
                All
              </button>
              {CHECK_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`btn btn--small${kindFilter === k ? " btn--active" : ""}`}
                  onClick={() => setQuery({ kind: k })}
                >
                  {capital(k)}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span className="field__label">Severity</span>
            <div className="segmented">
              <button
                type="button"
                className={`btn btn--small${sevFilter === "all" ? " btn--active" : ""}`}
                onClick={() => setQuery({ severity: null })}
              >
                All
              </button>
              {SEVERITIES.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`btn btn--small${sevFilter === s ? " btn--active" : ""}`}
                  onClick={() => setQuery({ severity: s })}
                >
                  {capital(s)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="empty-note">No checks match those filters.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Kind</th>
                  <th>Severity</th>
                  <th>Current</th>
                  <th>Mono</th>
                  <th className="num">Active flagged</th>
                  <th>Detection floor</th>
                  <th>Blinded audit</th>
                  <th>Disposition</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const cur = c.results.byGeneration.current;
                  const mono = c.results.byGeneration.mono;
                  return (
                    <tr key={c.id}>
                      <td>
                        <div>
                          <Link to={`/checks/${c.id}`}>
                            <strong>{c.name}</strong>
                          </Link>
                        </div>
                        <div className="muted" style={{ fontSize: "0.78rem", marginTop: "0.15rem" }}>
                          {c.question}
                        </div>
                      </td>
                      <td>
                        <KindBadge kind={c.kind} />
                      </td>
                      <td>
                        <SeverityBadge severity={c.severity} />
                      </td>
                      <td>
                        {cur ? (
                          <div>
                            <div className="num">
                              {pct(cur.interval.rate)} ({ofN(cur.flagged, cur.episodes)})
                            </div>
                            <IntervalStrip
                              rate={cur.interval.rate}
                              ciLow={cur.interval.ciLow}
                              ciHigh={cur.interval.ciHigh}
                              max={maxRate}
                              color="var(--series-1)"
                            />
                          </div>
                        ) : (
                          <span className="muted">n/a</span>
                        )}
                      </td>
                      <td>
                        {mono ? (
                          <div>
                            <div className="num">
                              {pct(mono.interval.rate)} ({ofN(mono.flagged, mono.episodes)})
                            </div>
                            <IntervalStrip
                              rate={mono.interval.rate}
                              ciLow={mono.interval.ciLow}
                              ciHigh={mono.interval.ciHigh}
                              max={maxRate}
                              color="var(--series-2)"
                            />
                          </div>
                        ) : (
                          <span className="muted">n/a</span>
                        )}
                      </td>
                      <td className="num">{int(c.results.activeFlagged)}</td>
                      <td style={{ maxWidth: "220px", fontSize: "0.8rem" }}>
                        {c.floor ? c.floor.summary : <span className="muted">Not planted</span>}
                      </td>
                      <td style={{ maxWidth: "200px", fontSize: "0.8rem" }}>
                        {c.audit ? (
                          <Link to={`/audit?check=${c.id}`}>
                            {pct(c.audit.precision.rate, 0)} ({ofN(c.audit.flaggedConfirmed, c.audit.flaggedReviewed)})
                            <span className="muted"> ({pctRange(c.audit.precision.ciLow, c.audit.precision.ciHigh, 0)})</span>
                          </Link>
                        ) : (
                          <span className="muted">Not audited</span>
                        )}
                      </td>
                      <td>
                        <DispositionBadge disposition={c.disposition} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        id="qa-reproduction"
        title="Mecka QA reproduction"
        intro={`Every field in the stored zarr.attrs["qa"] block on ${int(qa.episodes)} mono episodes was recomputed from the raw arrays and checked against the stored values.`}
      >
        <Facts
          items={[
            ["Mono index episodes", int(qa.indexStats.episodes)],
            ["Mono index hours", hours(qa.indexStats.hours)],
            ["glitch_frames > 0", `${ofN(qa.indexStats.glitchNonzero, qa.indexStats.episodes)} (${pct(qa.indexStats.glitchNonzero / qa.indexStats.episodes)})`],
            ["zero_hand_frames > 0", int(qa.indexStats.zeroHandNonzero)],
            ["frozen_cam_frames > 0", int(qa.indexStats.frozenCamNonzero)],
          ]}
        />

        <div className="table-wrap" style={{ marginTop: "1rem" }}>
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Exact definition</th>
                <th className="num">Matched</th>
                <th className="num">Max abs diff</th>
              </tr>
            </thead>
            <tbody>
              {qa.fields.map((f) => (
                <tr key={f.field}>
                  <td>
                    <code>{f.field}</code>
                  </td>
                  <td>{f.definition}</td>
                  <td className="num">{ofN(f.matched, qa.episodes)}</td>
                  <td className="num mono">{formatMaxDiff(f.maxAbsDiff)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="blindspot-grid">
          {qa.blindSpots.map((b) => (
            <article className="blindspot-card" key={b.title}>
              <h3>{b.title}</h3>
              <p>{b.detail}</p>
            </article>
          ))}
        </div>
      </Section>
    </>
  );
}
