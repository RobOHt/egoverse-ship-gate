import { use } from "react";
import { Link } from "../app/router";
import { ChartFrame, GENERATION_COLOR, Legend, LegendItem } from "../components/chart/core";
import { RecallPanel, type RecallSeries } from "../components/chart/RecallPanel";
import { CopyButton, Facts, PageHeader, Section } from "../components/ui";
import { loadBenchmark, loadChecks } from "../data/load";
import { capital, date, int, ofN, pValue, pct, sizeWithUnit } from "../lib/format";

const DETECTOR_LABELS: Record<string, string> = {
  mecka_glitch_rule: "Mecka glitch rule",
  exact_fill_rule: "Exact hold/linear fill rule",
  acceleration_rule: "Wrist acceleration rule",
};

export default function BenchmarkPage() {
  const benchP = loadBenchmark();
  const checksP = loadChecks();

  const bench = use(benchP);
  const checks = use(checksP);

  const checkById = new Map(checks.map((c) => [c.id, c]));
  const defectById = new Map(bench.defects.map((d) => [d.id, d]));

  const detectorName = (id: string) => checkById.get(id)?.name ?? DETECTOR_LABELS[id] ?? id;

  // Group results by (defectId, checkId) preserving defect catalog order
  const panelGroups: {
    key: string;
    defectId: string;
    checkId: string;
    title: string;
    subtitle: string;
    unit: string;
    sizes: number[];
    series: RecallSeries[];
  }[] = [];

  for (const defect of bench.defects) {
    const forDefect = bench.results.filter((r) => r.defectId === defect.id);
    const checkIds = [...new Set(forDefect.map((r) => r.checkId))];
    for (const checkId of checkIds) {
      const rows = forDefect.filter((r) => r.checkId === checkId);
      const gens = [...new Set(rows.map((r) => r.generation))];
      const series: RecallSeries[] = gens.map((g) => {
        const gRows = rows.filter((r) => r.generation === g);
        return {
          generation: g,
          falseAlarm: gRows[0]?.falseAlarmRate,
          points: gRows.map((r) => ({ size: r.size, recall: r.recall, n: r.n })),
        };
      });
      panelGroups.push({
        key: `${defect.id}:${checkId}`,
        defectId: defect.id,
        checkId,
        title: `${defect.label} · ${detectorName(checkId)}`,
        subtitle: `Version ${rows[0]?.checkVersion ?? "v1"}`,
        unit: defect.unit,
        sizes: defect.sizes,
        series,
      });
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Frozen detection floors"
        title="Planted-defect benchmark"
        lead="Known defects planted at graded sizes into a cleaned base of current and mono episodes, measuring recall at a calibrated false-alarm budget."
      />

      <Section id="manifest" title="Frozen benchmark manifest">
        <Facts
          items={[
            ["Version", <code>{bench.version}</code>],
            ["Frozen at", date(bench.frozenAt, true)],
            ["Random seed", <span className="mono">{String(bench.seed)}</span>],
            [
              "Manifest SHA-256",
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                <code style={{ fontSize: "0.76rem" }}>{bench.manifestSha256.slice(0, 16)}...</code>
                <CopyButton text={bench.manifestSha256} label="Copy hash" />
              </span>,
            ],
          ]}
        />
      </Section>

      <Section
        id="base"
        title="Cleaned base episodes"
        intro="Before planting any synthetic defect, every gate and verifier check runs on the candidate base episodes. Pre-existing flagged episodes are counted and removed rather than assumed clean."
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Generation</th>
                <th className="num">Candidates drawn</th>
                <th className="num">Already flagged</th>
                <th className="num">Removed</th>
                <th className="num">Clean base used</th>
              </tr>
            </thead>
            <tbody>
              {bench.base.map((b) => (
                <tr key={b.generation}>
                  <td>{capital(b.generation)}</td>
                  <td className="num">{int(b.candidates)}</td>
                  <td className="num">
                    {int(b.preExistingFlagged)} ({pct(b.preExistingFlagged / b.candidates)})
                  </td>
                  <td className="num">{int(b.removed)}</td>
                  <td className="num">
                    <strong>{int(b.used)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="catalog" title={`Planted defect catalog (${int(bench.defects.length)} families)`}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Defect</th>
                <th>Planted sizes</th>
                <th>Definition</th>
              </tr>
            </thead>
            <tbody>
              {bench.defects.map((d) => (
                <tr key={d.id}>
                  <td>
                    <strong>{d.label}</strong>
                    <div className="muted mono" style={{ fontSize: "0.74rem" }}>
                      {d.id}
                    </div>
                  </td>
                  <td className="num">{d.sizes.map((s) => sizeWithUnit(s, d.unit)).join(", ")}</td>
                  <td>{d.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section
        id="floors"
        title="Recall curves by defect and detector"
        intro="Each panel plots recall against planted defect size for current and mono data. Open rings on the left show the false-alarm rate on the clean base at the same threshold."
      >
        <ChartFrame
          title="Detection floors across planted defect sizes"
          subtitle="Toggle the table view to inspect every recall and false-alarm value"
          legend={
            <Legend>
              <LegendItem color={GENERATION_COLOR.current} shape="line">
                Current
              </LegendItem>
              <LegendItem color={GENERATION_COLOR.mono} shape="line">
                Mono
              </LegendItem>
              <LegendItem color="var(--ink-2)" shape="ring">
                Clean base false-alarm rate
              </LegendItem>
            </Legend>
          }
          table={
            <table>
              <thead>
                <tr>
                  <th>Defect</th>
                  <th>Detector</th>
                  <th>Generation</th>
                  <th className="num">Size</th>
                  <th className="num">Recall</th>
                  <th className="num">Clean false alarms</th>
                  <th className="num">n</th>
                </tr>
              </thead>
              <tbody>
                {bench.results.map((r, idx) => {
                  const unit = defectById.get(r.defectId)?.unit ?? "";
                  return (
                    <tr key={idx}>
                      <td>{defectById.get(r.defectId)?.label ?? r.defectId}</td>
                      <td>
                        {checkById.has(r.checkId) ? (
                          <Link to={`/checks/${r.checkId}`}>{detectorName(r.checkId)}</Link>
                        ) : (
                          detectorName(r.checkId)
                        )}
                      </td>
                      <td>{capital(r.generation)}</td>
                      <td className="num">{sizeWithUnit(r.size, unit)}</td>
                      <td className="num">{pct(r.recall)}</td>
                      <td className="num">{pct(r.falseAlarmRate)}</td>
                      <td className="num">{int(r.n)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          }
        >
          <div className="recall-grid">
            {panelGroups.map((g) => (
              <RecallPanel
                key={g.key}
                title={g.title}
                subtitle={g.subtitle}
                unit={g.unit}
                sizes={g.sizes}
                series={g.series}
              />
            ))}
          </div>
        </ChartFrame>
      </Section>

      <Section
        id="comparisons"
        title="Paired detector comparisons (McNemar exact test)"
        intro="Paired episode-by-episode comparison of Mecka's glitch rule against slam_jump on the same planted head jumps."
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Generation</th>
                <th className="num">Jump size</th>
                <th>Detector A vs B</th>
                <th className="num">Both caught</th>
                <th className="num">A only</th>
                <th className="num">B only</th>
                <th className="num">Neither</th>
                <th className="num">Exact p</th>
              </tr>
            </thead>
            <tbody>
              {bench.comparisons.map((c, idx) => {
                const unit = defectById.get(c.defectId)?.unit ?? "";
                const total = c.both + c.aOnly + c.bOnly + c.neither;
                return (
                  <tr key={idx}>
                    <td>{capital(c.generation)}</td>
                    <td className="num">{sizeWithUnit(c.size, unit)}</td>
                    <td>
                      <div>
                        <strong>{detectorName(c.a)}</strong> vs <strong>{detectorName(c.b)}</strong>
                      </div>
                      <div className="muted" style={{ fontSize: "0.75rem" }}>
                        {c.label}
                      </div>
                    </td>
                    <td className="num">{ofN(c.both, total)}</td>
                    <td className="num">{int(c.aOnly)}</td>
                    <td className="num">{int(c.bOnly)}</td>
                    <td className="num">{int(c.neither)}</td>
                    <td className="num mono">{pValue(c.mcnemarP)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="notes" title="Benchmark notes and limits">
        <div className="card">
          <ul className="plain-list">
            {bench.notes.map((n, i) => (
              <li key={i} className="muted" style={{ fontSize: "0.88rem" }}>
                {n}
              </li>
            ))}
          </ul>
        </div>
      </Section>
    </>
  );
}
