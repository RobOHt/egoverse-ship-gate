/**
 * Data contract between the Python pipeline (pipeline/shipgate/export.py) and the web app.
 *
 * The pipeline writes these JSON files into web/public/data/ and the app fetches them at runtime
 * (relative URLs, so the site works under the GitHub Pages base path /egoverse-ship-gate/).
 *
 *   data/meta.json             Meta
 *   data/checks.json           Check[]
 *   data/episodes.json         EpisodeRow[]
 *   data/episodes/<id>.json    EpisodeDetail   (only for rows with hasDetail = true)
 *   data/batch.json            BatchReport
 *   data/funnel.json           Funnel
 *   data/benchmark.json        Benchmark
 *   data/audit.json            AuditSet
 *   data/qa_reproduction.json  QaReproduction
 *   data/frames/<file>.jpg     images referenced by EpisodeDetail.keyframes and AuditItem.image
 *
 * Rules for every file:
 *   - No operator ids, no person names, no per-person fields. Episode hashes are fine (they are
 *     public in the EgoVerse explorer).
 *   - Rates are fractions in [0, 1]; the UI formats them as percentages.
 *   - Confidence intervals are 95% unless a field says otherwise; ciLow/ciHigh are fractions.
 *   - Times are seconds, distances metres, angles degrees, unless the field name says otherwise.
 *   - Every number must be reproducible by `python -m shipgate build` from the raw episodes.
 */

export type Generation = "current" | "legacy" | "mono";
export type Prefix = "flagship" | "freeform" | "mono";
export type Severity = "critical" | "major" | "minor" | "info";
export type CheckKind = "baseline" | "gate" | "verifier" | "monitor";
export type Disposition = "drop" | "trim" | "mark" | "review" | "none";

export interface Interval {
  /** point estimate, fraction */
  rate: number;
  ciLow: number;
  ciHigh: number;
  /** method used for the interval, e.g. "wilson", "clopper-pearson", "bootstrap" */
  method: string;
}

export interface Meta {
  generatedAt: string; // ISO timestamp of the pipeline run
  gitSha?: string;
  dataset: {
    name: string; // "EgoVerse"
    lab: string; // "mecka"
    license: string; // "CC BY-SA 4.0"
    sources: { label: string; url: string }[];
  };
  snapshot: {
    bucketListedAt: string; // when the R2 inventory was listed (ISO date)
    workbenchQueriedAt: string; // when the Research Workbench aggregates were queried (ISO)
  };
  sample: {
    total: number; // episodes analysed
    byGeneration: Record<Generation, number>;
    activeInDb: number; // of those, active in the EgoVerse database
    randomActiveBatch: number; // size of the random active batch used for the ship report
    description: string; // one paragraph, how the sample was drawn
  };
  /** "Looks perfect" results and what the gate finds underneath; drives the home page. */
  headlines: Headline[];
}

export interface Headline {
  id: string;
  looksPerfect: string; // e.g. "Hand tracking coverage"
  looksPerfectValue: string; // e.g. "100% on all 440 current and mono episodes"
  source: string; // where that number comes from, e.g. "zarr arrays: no empty hand rows"
  reality: string; // what the gate shows underneath, one or two sentences
  realityValue: string; // e.g. "47 of 440 episodes"
  checkId: string; // check that finds it (links to the check page)
  exampleEpisodeId?: string;
}

export interface Check {
  id: string; // e.g. "hand_out_of_view"
  name: string; // e.g. "Hand outside the camera image"
  kind: CheckKind;
  severity: Severity;
  question: string; // what the check answers, one sentence
  rule: string; // exact rule in words, including thresholds
  params: Record<string, number | string | boolean>;
  why: string; // why it matters for a team training on the data
  gaming: string; // how a pipeline could pass it without being good, and what closes the gap
  disposition: Disposition;
  dispositionDetail: string; // e.g. "trim the flagged frames plus 15 frames either side"
  implementation: string; // repo path, e.g. "pipeline/shipgate/checks/visibility.py"
  results: {
    byGeneration: Partial<
      Record<
        Generation,
        {
          episodes: number;
          flagged: number;
          interval: Interval; // flagged / episodes
          frameShare?: number; // share of all frames flagged, when the check is frame level
        }
      >
    >;
    activeFlagged: number; // flagged episodes that are active in the database
    randomActiveFlagged?: number; // flagged episodes inside the random active batch
  };
  /** Detection floor measured by planting known defects (benchmark.json has the full grid). */
  floor?: {
    defectId: string;
    budget: string; // e.g. "0.1% of clean frames"
    points: { generation: Generation; size: number; unit: string; recall: number; n: number }[];
    summary: string; // e.g. "caught from 5 cm on current data and from 10 cm on mono data"
  };
  /** Blinded audit of flagged items plus controls (audit.json has every item). */
  audit?: {
    flaggedReviewed: number;
    flaggedConfirmed: number; // majority or adjudicated label says the defect is real
    precision: Interval;
    controlsReviewed: number;
    controlsWithDefect: number; // defects found among unflagged controls (missed by the check)
    agreement?: { kappa: number; ciLow: number; ciHigh: number; raters: string[]; items: number };
    summary: string;
  };
  exampleEpisodeIds: string[];
}

export interface EpisodeRow {
  id: string; // episode hash, 24 hex characters
  prefix: Prefix;
  generation: Generation;
  active: boolean | null; // active in the EgoVerse database, null if unknown
  sampleGroup: string; // e.g. "sample49", "random_freeform", "random_flagship", "mono_top_qa", "mono_random"
  inRandomActiveBatch: boolean; // part of the random active batch in batch.json
  frames: number;
  seconds: number;
  task: string | null; // database task label when known
  license: string | null;
  flags: string[]; // ids of gate and verifier checks that flagged this episode
  monitors: string[]; // ids of monitor checks that raised a candidate
  metrics: Record<string, number | null>; // key metrics, see METRIC_LABELS in the app
  meckaQa: Record<string, number> | null; // the stored qa block (mono only)
  hasDetail: boolean; // episodes/<id>.json exists
  explorerUrl: string | null; // https://partners.mecka.ai/egoverse?search=<id>#explorer when active
}

export interface EpisodeDetail {
  id: string;
  fps: number;
  frames: number;
  /** Downsampled series. t is seconds; every array has the same length as t. */
  series: {
    t: number[];
    headSpeed: number[]; // m/s
    headRotSpeed: number[]; // deg/s
    wristSpeedWorld: { left: number[]; right: number[] }; // m/s, max in the bin
    wristSpeedCamera: { left: number[]; right: number[] }; // m/s, max in the bin
    outOfView: { left: number[]; right: number[] }; // share of frames in the bin with the hand outside the image
    boneDev: { left: number[]; right: number[] }; // max relative bone deviation in the bin
  };
  /** Top-down head path (x, y in metres), downsampled, for a small trajectory plot. */
  headPathXY: [number, number][];
  events: {
    checkId: string;
    startFrame: number;
    endFrame: number; // exclusive
    label: string;
    severity: Severity;
  }[];
  keyframes: {
    frame: number;
    t: number;
    image: string; // path relative to data/, e.g. "frames/69b5336c_f00655.jpg"
    overlay: boolean; // projected skeletons drawn on the image
    caption: string;
    checkId?: string;
  }[];
}

export interface BatchReport {
  batchId: string;
  description: string;
  n: number;
  hours: number;
  spec: Spec;
  before: {
    flagged: number;
    interval: Interval; // flagged / n
    upperBound: number; // one sided upper bound at spec.confidence
    decision: "ship" | "no-ship";
    byRule: { checkId: string; flagged: number }[];
  };
  dispositions: { checkId: string; action: Disposition; episodes: number; hoursRemoved: number; detail: string }[];
  after: {
    flagged: number; // episodes still failing a critical rule after dispositions
    interval: Interval;
    upperBound: number;
    decision: "ship" | "no-ship";
    hoursShippable: number;
    hoursHeld: number;
  };
  stability: {
    /** probability that the decision would flip if the batch were redrawn (bootstrap) */
    flipProbability: number;
    bootstrapReps: number;
    /** audit sample sizes needed to decide at a given true rate, for the planning widget */
    sampleSizes: { trueRate: number; n: number }[];
  };
  episodeIds: string[];
}

export interface Spec {
  id: string; // e.g. "egocentric-manipulation"
  version: string; // e.g. "v1"
  criticalRules: string[]; // check ids
  majorRules: string[];
  maxCriticalRate: number; // e.g. 0.05
  confidence: number; // e.g. 0.95
  method: string; // e.g. "one sided Wilson upper bound"
  text: string; // the spec as YAML, shown verbatim
}

export interface Funnel {
  stages: {
    id: string;
    label: string;
    hours: number;
    ciLow?: number;
    ciHigh?: number;
    episodes?: number;
    note: string;
    source: string; // script or endpoint the number comes from
  }[];
  losses: {
    id: string;
    label: string;
    hours: number;
    ciLow?: number;
    ciHigh?: number;
    note: string;
  }[];
  caveats: string[];
}

export interface Benchmark {
  version: string; // e.g. "planted-v1"
  frozenAt: string;
  seed: number;
  manifestSha256: string; // hash of the frozen manifest (episode ids, defects, seeds)
  base: {
    generation: Generation;
    candidates: number;
    preExistingFlagged: number; // flagged by any gate check before planting
    removed: number;
    used: number;
  }[];
  defects: { id: string; label: string; sizes: number[]; unit: string; description: string }[];
  results: {
    defectId: string;
    checkId: string;
    checkVersion: string;
    generation: Generation;
    size: number;
    recall: number;
    n: number;
    falseAlarmRate: number; // on the clean base at the same threshold
  }[];
  comparisons: {
    label: string;
    a: string; // e.g. "mecka_glitch_rule"
    b: string; // e.g. "slam_jump"
    defectId: string;
    generation: Generation;
    size: number;
    aOnly: number;
    bOnly: number;
    both: number;
    neither: number;
    mcnemarP: number;
  }[];
  notes: string[];
}

export interface AuditItem {
  id: string;
  checkId: string;
  episodeId: string;
  frame: number;
  kind: "flagged" | "control"; // reviewers never see this field
  images: string[]; // one or two images, paths relative to data/
  question: string; // rubric question shown to the reviewer
  options: string[]; // answer options
  defectOptions: string[]; // which options mean "the defect is real"
  labels: { reviewer: string; label: string; reason: string }[];
}

export interface AuditSet {
  reviewers: { id: string; label: string; kind: "model" | "human"; model?: string; note: string }[];
  rubric: { checkId: string; question: string; guidance: string }[];
  design: string; // how items were sampled and blinded
  items: AuditItem[];
}

export interface QaReproduction {
  episodes: number;
  fields: { field: string; definition: string; matched: number; maxAbsDiff: number }[];
  blindSpots: { title: string; detail: string }[];
  indexStats: {
    episodes: number;
    hours: number;
    glitchNonzero: number;
    zeroHandNonzero: number;
    frozenCamNonzero: number;
  };
}
