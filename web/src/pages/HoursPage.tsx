import { use } from "react";
import { BarChart } from "../components/chart/BarChart";
import { ChartFrame, Legend, LegendItem } from "../components/chart/core";
import { PageHeader, Section } from "../components/ui";
import { loadFunnel } from "../data/load";
import { hours, int } from "../lib/format";

function lossColor(id: string): string {
  if (id === "idle_candidates" || id === "no_licence") return "var(--ink-3)";
  if (id.startsWith("held_") || id.startsWith("trimmed_") || id === "dropped") return "var(--serious)";
  return "var(--series-2)";
}

export default function HoursPage() {
  const funnel = use(loadFunnel());

  const stageRows = funnel.stages.map((s, idx) => ({
    id: s.id,
    label: s.label,
    value: s.hours,
    ciLow: s.ciLow,
    ciHigh: s.ciHigh,
    color: idx === funnel.stages.length - 1 ? "var(--good)" : "var(--series-1)",
    detail: s.note,
  }));

  const lossRows = funnel.losses.map((l) => ({
    id: l.id,
    label: l.label,
    value: l.hours,
    ciLow: l.ciLow,
    ciHigh: l.ciHigh,
    color: lossColor(l.id),
    detail: l.note,
  }));

  return (
    <>
      <PageHeader
        eyebrow="Loss accounting"
        title="Recorded hours funnel"
        lead="Accounting for where Mecka's public EgoVerse hours drop from bucket uploads down to episodes that clear the ship gate after dispositions."
      />

      <Section id="stages" title="Hours by pipeline stage">
        <ChartFrame
          title="Remaining hours at each stage"
          subtitle="Whiskers show 95% bootstrap confidence intervals where hours are estimated from random bucket draws"
          table={
            <table>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th className="num">Hours</th>
                  <th className="num">95% CI</th>
                  <th className="num">Episodes</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {funnel.stages.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.label}</strong>
                      <div className="muted" style={{ fontSize: "0.78rem", marginTop: "0.15rem" }}>
                        {s.note}
                      </div>
                    </td>
                    <td className="num">{hours(s.hours)}</td>
                    <td className="num">{s.ciLow !== undefined && s.ciHigh !== undefined ? `${hours(s.ciLow)} to ${hours(s.ciHigh)}` : "Exact"}</td>
                    <td className="num">{s.episodes !== undefined ? int(s.episodes) : "n/a"}</td>
                    <td style={{ fontSize: "0.8rem" }}>{s.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          <BarChart rows={stageRows} format={hours} ariaLabel="Remaining hours at each stage" intervalLabel="95% CI" />
        </ChartFrame>
      </Section>

      <Section
        id="losses"
        title="Where hours are lost, held, or flagged for review"
        intro="Pre-gate drops occur before active registration. Gate dispositions hold or trim defective frames. Monitor and licence rows are reported separately without removing hours."
      >
        <ChartFrame
          title="Hours by loss and review category"
          legend={
            <Legend>
              <LegendItem color="var(--series-2)" shape="square">
                Before active registration
              </LegendItem>
              <LegendItem color="var(--serious)" shape="square">
                Removed or held by ship gate
              </LegendItem>
              <LegendItem color="var(--ink-3)" shape="square">
                Reported only (not removed)
              </LegendItem>
            </Legend>
          }
          table={
            <table>
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num">Hours</th>
                  <th className="num">95% CI</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {funnel.losses.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <strong>{l.label}</strong>
                    </td>
                    <td className="num">{hours(l.hours)}</td>
                    <td className="num">{l.ciLow !== undefined && l.ciHigh !== undefined ? `${hours(l.ciLow)} to ${hours(l.ciHigh)}` : "Exact"}</td>
                    <td style={{ fontSize: "0.84rem" }}>{l.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          <BarChart rows={lossRows} format={hours} ariaLabel="Hours by loss and review category" labelWidth={250} intervalLabel="95% CI" />
        </ChartFrame>
      </Section>

      <Section id="caveats" title="Published caveats">
        <div className="card">
          <ul className="plain-list">
            {funnel.caveats.map((c, i) => (
              <li key={i} className="muted" style={{ fontSize: "0.88rem" }}>
                {c}
              </li>
            ))}
          </ul>
        </div>
      </Section>
    </>
  );
}
