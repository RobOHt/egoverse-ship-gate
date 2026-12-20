import { use, useMemo, useState } from "react";
import { Link, useQueryParams } from "../app/router";
import { PageHeader, Section } from "../components/ui";
import { dataUrl, loadAudit, loadChecks, loadEpisodes, loadMeta } from "../data/load";
import {
  auditFingerprint,
  auditStatsByCheck,
  exportLabels,
  isDefect,
  labelOf,
  modelReviewers,
} from "../lib/audit";
import { int, kappa, ofN, pct, pctRange } from "../lib/format";
import { useVisitorLabels } from "../lib/visitorLabels";

const PAGE_SIZE = 20;

export default function AuditPage() {
  const auditP = loadAudit();
  const checksP = loadChecks();
  const metaP = loadMeta();
  const episodesP = loadEpisodes();

  const audit = use(auditP);
  const checks = use(checksP);
  const meta = use(metaP);
  const episodes = use(episodesP);

  const [query, setQuery] = useQueryParams();
  const [blinded, setBlinded] = useState(false);

  const checkFilter = query.get("check") ?? "all";
  const statusFilter = query.get("status") ?? "all";
  const pageRaw = Number.parseInt(query.get("page") ?? "1", 10);

  const fp = useMemo(() => auditFingerprint(audit), [audit]);
  const { labels, setLabel, reset } = useVisitorLabels(fp);

  const models = useMemo(() => modelReviewers(audit), [audit]);
  const stats = useMemo(() => auditStatsByCheck(audit, labels, 1000), [audit, labels]);
  const checkById = useMemo(() => new Map(checks.map((c) => [c.id, c])), [checks]);
  const rubricByCheck = useMemo(() => new Map(audit.rubric.map((r) => [r.checkId, r])), [audit.rubric]);
  const detailEpIds = useMemo(() => new Set(episodes.filter((e) => e.hasDetail).map((e) => e.id)), [episodes]);

  const checkIds = useMemo(() => [...new Set(audit.items.map((i) => i.checkId))], [audit.items]);

  const filteredItems = useMemo(() => {
    return audit.items.filter((item) => {
      if (checkFilter !== "all" && item.checkId !== checkFilter) return false;
      if (statusFilter === "disagreements") {
        const calls = models.map((m) => isDefect(item, labelOf(item, m.id)));
        if (new Set(calls).size <= 1) return false;
      } else if (statusFilter === "unlabelled") {
        if (labels[item.id]) return false;
      } else if (statusFilter === "labelled") {
        if (!labels[item.id]) return false;
      }
      return true;
    });
  }, [audit.items, checkFilter, statusFilter, models, labels]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const page = Number.isFinite(pageRaw) ? Math.min(totalPages, Math.max(1, pageRaw)) : 1;
  const visibleItems = filteredItems.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const visitorCount = Object.keys(labels).length;

  const handleExport = () => {
    const doc = exportLabels(audit, labels, meta.generatedAt);
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "shipgate-audit-labels.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <PageHeader
        eyebrow="Blinded visual verification"
        title="Audit workspace"
        lead={`Blinded review of ${int(audit.items.length)} privacy-screened items across ${int(checkIds.length)} gate checks. Every label and reason is published, and you can relabel any item live to recompute precision and agreement in your browser.`}
      />

      <Section id="disclosure" title="Who reviewed the frames">
        <div className="callout callout--warn" style={{ marginBottom: "1rem" }}>
          <strong>Two blinded multimodal passes of Gemini 4 Neon, not human annotators.</strong> Every label and reason is published below so you can verify or override it. Your own labels stay in browser localStorage and recompute precision and Cohen's kappa live.
        </div>
        <p className="muted" style={{ fontSize: "0.88rem", marginBottom: "1rem", maxWidth: "78ch" }}>
          {audit.design}
        </p>
        <div className="two-col">
          {audit.reviewers.map((r) => (
            <div className="card" key={r.id}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", marginBottom: "0.35rem" }}>
                <strong>{r.label}</strong>
                <span className="badge badge--plain">{r.model ?? r.kind}</span>
              </div>
              <p className="muted" style={{ fontSize: "0.84rem" }}>
                {r.note}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        id="summary"
        title="Precision and agreement by check"
        intro="Model consensus precision counts a flagged item as confirmed only when both blinded passes choose a defect answer. Intervals are exact 95% Clopper-Pearson."
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Check</th>
                <th className="num">Model consensus precision</th>
                <th className="num">Controls with defect</th>
                <th className="num">Pass A vs B kappa</th>
                <th className="num">Your precision</th>
                <th className="num">Your controls</th>
                <th className="num">Your kappa vs models</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.checkId} data-audit-summary-check={s.checkId}>
                  <td>
                    <Link to={`/checks/${s.checkId}`}>{checkById.get(s.checkId)?.name ?? s.checkId}</Link>
                    <div className="muted" style={{ fontSize: "0.74rem" }}>
                      {int(s.flagged)} flagged · {int(s.controls)} controls · {int(s.models.disagreements)} disagreements
                    </div>
                  </td>
                  <td className="num">
                    <div>
                      <strong>{pct(s.models.precision.rate, 0)}</strong> ({ofN(s.models.confirmed, s.models.reviewed)})
                    </div>
                    <div className="muted" style={{ fontSize: "0.74rem" }}>
                      {pctRange(s.models.precision.ciLow, s.models.precision.ciHigh, 0)}
                    </div>
                  </td>
                  <td className="num">{ofN(s.models.controlsWithDefect, s.models.controlsReviewed)}</td>
                  <td className="num">
                    {s.modelAgreement ? (
                      <>
                        <div>
                          <strong>{kappa(s.modelAgreement.kappa)}</strong>
                        </div>
                        <div className="muted" style={{ fontSize: "0.74rem" }}>
                          {Number.isFinite(s.modelAgreement.ciLow)
                            ? `${kappa(s.modelAgreement.ciLow)} to ${kappa(s.modelAgreement.ciHigh)}`
                            : "n/a"}
                        </div>
                      </>
                    ) : (
                      "n/a"
                    )}
                  </td>
                  <td className="num" data-visitor-precision={s.checkId}>
                    {s.visitor.precision ? (
                      <>
                        <div>
                          <strong>{pct(s.visitor.precision.rate, 0)}</strong> ({ofN(s.visitor.confirmed, s.visitor.flaggedLabelled)})
                        </div>
                        <div className="muted" style={{ fontSize: "0.74rem" }}>
                          {pctRange(s.visitor.precision.ciLow, s.visitor.precision.ciHigh, 0)}
                        </div>
                      </>
                    ) : (
                      <span className="muted">Not labelled</span>
                    )}
                  </td>
                  <td className="num">
                    {s.visitor.controlsLabelled > 0 ? ofN(s.visitor.controlsWithDefect, s.visitor.controlsLabelled) : <span className="muted">0</span>}
                  </td>
                  <td className="num">
                    {s.visitor.labelled > 0 ? (
                      s.visitorAgreement.map((a) => (
                        <div key={a.raterB} style={{ fontSize: "0.76rem" }}>
                          {a.raterB.endsWith("-a") ? "A" : "B"} {kappa(a.kappa)} ({int(a.items)})
                        </div>
                      ))
                    ) : (
                      <span className="muted">n/a</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section
        id="items"
        title={`Audit items (${ofN(filteredItems.length, audit.items.length)})`}
        intro={
          visitorCount > 0
            ? `You have labelled ${int(visitorCount)} of ${int(audit.items.length)} items in this browser.`
            : "Enable blinded review to hide flagged status and model answers while you label."
        }
      >
        <div className="toolbar" role="region" aria-label="Audit controls">
          <div className="field">
            <label htmlFor="audit-check">Check</label>
            <select
              id="audit-check"
              className="select"
              value={checkFilter}
              onChange={(e) => setQuery({ check: e.target.value === "all" ? null : e.target.value, page: null })}
            >
              <option value="all">All checks ({int(audit.items.length)})</option>
              {checkIds.map((cid) => (
                <option key={cid} value={cid}>
                  {checkById.get(cid)?.name ?? cid}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="audit-status">Filter</label>
            <select
              id="audit-status"
              className="select"
              value={statusFilter}
              onChange={(e) => setQuery({ status: e.target.value === "all" ? null : e.target.value, page: null })}
            >
              <option value="all">All items</option>
              <option value="disagreements">Model disagreements only</option>
              <option value="unlabelled">Unlabelled by you</option>
              <option value="labelled">Labelled by you</option>
            </select>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={blinded}
              onChange={(e) => setBlinded(e.target.checked)}
              data-testid="blinded-toggle"
            />
            Blinded review (hide status and model labels)
          </label>

          <div style={{ marginLeft: "auto", display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
            <button type="button" className="btn btn--small" onClick={handleExport} disabled={visitorCount === 0}>
              Export JSON ({int(visitorCount)})
            </button>
            <button type="button" className="btn btn--small" onClick={reset} disabled={visitorCount === 0}>
              Clear labels
            </button>
          </div>
        </div>

        {visibleItems.length === 0 ? (
          <p className="empty-note">No audit items match those filters.</p>
        ) : (
          <>
            <div className="audit-list">
              {visibleItems.map((item) => {
                const rubric = rubricByCheck.get(item.checkId);
                const myLabel = labels[item.id]?.label;
                const calls = models.map((m) => isDefect(item, labelOf(item, m.id)));
                const disagreed = new Set(calls).size > 1;
                return (
                  <article className="audit-card" key={item.id} data-audit-item={item.id}>
                    <div className="audit-card__head">
                      <div className="audit-card__id">
                        <strong className="mono">{item.id}</strong>
                        <span className="badge badge--plain">{checkById.get(item.checkId)?.name ?? item.checkId}</span>
                        {!blinded ? (
                          <>
                            <span
                              className={`badge ${item.kind === "flagged" ? "badge--critical" : "badge--good"}`}
                              data-testid="item-kind-badge"
                            >
                              {item.kind === "flagged" ? "Flagged" : "Control"}
                            </span>
                            {disagreed ? <span className="badge badge--minor">Pass disagreement</span> : null}
                            <span className="muted mono" style={{ fontSize: "0.76rem" }}>
                              {detailEpIds.has(item.episodeId) ? (
                                <Link to={`/episodes/${item.episodeId}`}>{item.episodeId}</Link>
                              ) : (
                                item.episodeId
                              )}{" "}
                              · f{int(item.frame)}
                            </span>
                          </>
                        ) : null}
                      </div>
                      {myLabel ? <span className="badge badge--outline">Your label · {myLabel}</span> : null}
                    </div>

                    <div className={`audit-images ${item.images.length > 1 ? "audit-images--pair" : "audit-images--single"}`}>
                      {item.images.map((img, idx) => (
                        <figure className="audit-image-box" key={img}>
                          <img
                            src={dataUrl(img)}
                            alt={`${item.id} ${item.images.length > 1 ? `frame ${idx + 1}` : "frame"}`}
                            loading="lazy"
                          />
                          {item.images.length > 1 ? <figcaption>{idx === 0 ? "Frame A" : "Frame B"}</figcaption> : null}
                        </figure>
                      ))}
                    </div>

                    <div className="audit-question">{item.question}</div>
                    {rubric ? <p className="audit-guidance">{rubric.guidance}</p> : null}

                    <div className="audit-options" role="group" aria-label={`Label item ${item.id}`}>
                      {item.options.map((opt) => {
                        const active = myLabel === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            className={`btn btn--small${active ? " btn--active" : ""}`}
                            aria-pressed={active}
                            onClick={() => setLabel(item.id, opt)}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>

                    {blinded ? (
                      <p className="muted" style={{ fontSize: "0.8rem" }}>
                        Blinded review is active. Flagged status and model labels are hidden.
                      </p>
                    ) : (
                      <div className="audit-labels" data-testid="model-labels">
                        {item.labels.map((l) => {
                          const rev = audit.reviewers.find((r) => r.id === l.reviewer);
                          const defect = isDefect(item, l.label);
                          return (
                            <div className="audit-label-box" key={l.reviewer}>
                              <div className="audit-label-box__head">
                                <strong>{rev?.label ?? l.reviewer}</strong>
                                <span className={`badge ${defect ? "badge--critical" : "badge--good"}`}>{l.label}</span>
                              </div>
                              <p className="audit-label-box__reason">{l.reason}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

            {totalPages > 1 ? (
              <div className="pager">
                <span>
                  Page {int(page)} of {int(totalPages)} ({int(filteredItems.length)} matching items)
                </span>
                <div className="pager__controls">
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={page <= 1}
                    onClick={() => setQuery({ page: page - 1 <= 1 ? null : String(page - 1) })}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={page >= totalPages}
                    onClick={() => setQuery({ page: String(page + 1) })}
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </Section>
    </>
  );
}
