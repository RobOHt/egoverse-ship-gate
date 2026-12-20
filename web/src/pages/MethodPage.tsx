import { use } from "react";
import { ExternalLink, Facts, PageHeader, Section } from "../components/ui";
import { loadAudit, loadBatch, loadBenchmark, loadMeta, loadQaReproduction } from "../data/load";
import { date, int, pct, pct0 } from "../lib/format";

export default function MethodPage() {
  const metaP = loadMeta();
  const batchP = loadBatch();
  const qaP = loadQaReproduction();
  const benchP = loadBenchmark();
  const auditP = loadAudit();

  const meta = use(metaP);
  const batch = use(batchP);
  const qa = use(qaP);
  const bench = use(benchP);
  const audit = use(auditP);

  return (
    <>
      <PageHeader
        eyebrow="Methodology, privacy, and limits"
        title="Method"
        lead="How the episode sample was drawn, how each check and interval is computed, how frames were screened for privacy, and where this analysis stops."
      />

      <Section id="sample" title="Sample design and snapshots">
        <p className="prose muted" style={{ marginBottom: "1rem" }}>
          {meta.sample.description}
        </p>
        <Facts
          items={[
            ["Total episodes analyzed", int(meta.sample.total)],
            ["Current generation", int(meta.sample.byGeneration.current ?? 0)],
            ["Mono generation", int(meta.sample.byGeneration.mono ?? 0)],
            ["Legacy generation", int(meta.sample.byGeneration.legacy ?? 0)],
            ["Active in database", int(meta.sample.activeInDb)],
            ["Random active batch", int(meta.sample.randomActiveBatch)],
            ["Bucket inventory date", date(meta.snapshot.bucketListedAt)],
            ["Workbench query time", date(meta.snapshot.workbenchQueriedAt, true)],
          ]}
        />
      </Section>

      <Section id="coordinates" title="Coordinate convention and QA reproduction">
        <div className="card prose">
          <p>
            Every episode array is sliced to its stored <code>total_frames</code> length before any check runs. Trailing rows past <code>total_frames</code> are spec-allowed padding rather than corruption, so slicing avoids false alarms on mono arrays.
          </p>
          <p>
            All {int(qa.fields.length)} fields in Mecka's stored <code>zarr.attrs["qa"]</code> block were reproduced on {int(qa.episodes)} of {int(qa.episodes)} mono episodes within numerical tolerance. Hand keypoints are projected into the camera image through <code>obs_head_pose</code> and the episode's camera intrinsics for visibility checks, and wrist velocity is evaluated in both world and camera frames so SLAM relocalisations can be separated from real hand motion.
          </p>
        </div>
      </Section>

      <Section id="statistics" title="Statistical methods">
        <div className="two-col">
          <div className="card">
            <h3 style={{ fontSize: "0.95rem", marginBottom: "0.4rem" }}>Rates and ship rule</h3>
            <p className="muted" style={{ fontSize: "0.86rem" }}>
              Episode defect rates report two-sided 95% Wilson score intervals. The ship rule compares the one-sided {pct0(batch.spec.confidence)} Wilson upper bound against the {pct(batch.spec.maxCriticalRate)} critical-defect limit. Decision stability resamples the batch with replacement {int(batch.stability.bootstrapReps)} times and reports the fraction of draws that flip the call.
            </p>
          </div>

          <div className="card">
            <h3 style={{ fontSize: "0.95rem", marginBottom: "0.4rem" }}>Audit precision and agreement</h3>
            <p className="muted" style={{ fontSize: "0.86rem" }}>
              Blinded audit precision uses exact two-sided 95% Clopper-Pearson intervals because reviewed counts per check are small ({int(audit.items.length)} items total across {int(audit.rubric.length)} checks). Inter-rater agreement uses Cohen's kappa on the binary defect call with a percentile bootstrap 95% confidence interval over items.
            </p>
          </div>

          <div className="card">
            <h3 style={{ fontSize: "0.95rem", marginBottom: "0.4rem" }}>Planted-defect benchmark</h3>
            <p className="muted" style={{ fontSize: "0.86rem" }}>
              Benchmark version <code>{bench.version}</code> draws candidate episodes with seed {int(bench.seed)}, removes any episode already flagged by a gate or verifier check, plants graded defects, and compares paired detectors using McNemar's exact two-sided test on discordant episodes.
            </p>
          </div>

          <div className="card">
            <h3 style={{ fontSize: "0.95rem", marginBottom: "0.4rem" }}>Sample-size planning</h3>
            <p className="muted" style={{ fontSize: "0.86rem" }}>
              For any candidate true rate below the spec limit, the planner solves for the smallest batch size n where the one-sided Wilson upper bound evaluated at the expected flagged count clears the limit.
            </p>
          </div>
        </div>
      </Section>

      <Section id="privacy" title="Privacy screening and operator-ID guarantee">
        <div className="card prose">
          <p>
            No operator identifiers, collector names, or per-person attributes are read into or emitted by the published data files. The metadata contract check verifies only whether the operator attribute is present in raw metadata without storing its value. Episode hashes are retained because they are public identifiers in the EgoVerse Explorer.
          </p>
          <p>
            Every published keyframe and audit image is downscaled to JPEG and screened before publication. Any frame showing a human face, a screen with readable personal text, or a document is excluded from the public bundle.
          </p>
        </div>
      </Section>

      <Section id="limits" title="Explicit limits">
        <div className="card">
          <ul className="plain-list muted" style={{ fontSize: "0.88rem" }}>
            <li>
              The blinded audit uses two independent multimodal passes of Gemini 4 Neon rather than human raters. Test-retest kappa on one model family is an upper bound on human or cross-model agreement, which is why every label, reason, and frame is published for live visitor relabelling.
            </li>
            <li>
              The random active batch contains {int(batch.n)} episodes, so extrapolated hours in the funnel carry wide bootstrap confidence intervals.
            </li>
            <li>
              The mono subset carries no preview videos and no active database rows, so its episodes cannot be visually audited against video.
            </li>
            <li>
              Planted-defect recall measures one defect family on one hand at a time. Compound failures and learned trajectory fills that look locally smooth are outside what kinematic thresholds catch.
            </li>
            <li>
              This demo is independent and not affiliated with Mecka AI or the EgoVerse consortium.
            </li>
          </ul>
        </div>
      </Section>

      <Section id="attribution" title="Sources, attribution, and licences">
        <div className="card">
          <p className="muted" style={{ fontSize: "0.88rem", marginBottom: "0.85rem" }}>
            Episode data and frames derived from {meta.dataset.name} are licensed {meta.dataset.license}, with attribution to the EgoVerse consortium and Mecka AI. Original pipeline and web code in this repository are licensed under the MIT licence.
          </p>
          <ul className="plain-list">
            {meta.dataset.sources.map((s) => (
              <li key={s.url}>
                <ExternalLink href={s.url}>{s.label}</ExternalLink>
              </li>
            ))}
          </ul>
        </div>
      </Section>
    </>
  );
}
