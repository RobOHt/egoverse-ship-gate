/**
 * Runtime validation of the JSON files against the data contract in ./types.ts.
 *
 * Structural problems (a missing field, a wrong type) are errors: the app refuses the file and
 * names the field. Soft problems (an enum value the UI does not know, a rate outside [0, 1]) are
 * warnings: the app renders and logs them, and the contract tests fail on them.
 */
import type {
  AuditSet,
  BatchReport,
  Benchmark,
  Check,
  EpisodeDetail,
  EpisodeRow,
  Funnel,
  Meta,
  QaReproduction,
} from "./types";

export interface Issue {
  path: string;
  message: string;
  level: "error" | "warn";
}

type Validator = (value: unknown, path: string, issues: Issue[]) => void;

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  return typeof value;
}

function expected(path: string, what: string, value: unknown, issues: Issue[]) {
  issues.push({ path, message: `expected ${what}, got ${describe(value)}`, level: "error" });
}

const str: Validator = (v, p, out) => {
  if (typeof v !== "string") expected(p, "string", v, out);
};

const num: Validator = (v, p, out) => {
  if (typeof v !== "number" || !Number.isFinite(v)) expected(p, "finite number", v, out);
};

const bool: Validator = (v, p, out) => {
  if (typeof v !== "boolean") expected(p, "boolean", v, out);
};

/** A fraction in [0, 1]; a value outside the range is a warning. */
const frac: Validator = (v, p, out) => {
  num(v, p, out);
  if (typeof v === "number" && Number.isFinite(v) && (v < -1e-9 || v > 1 + 1e-9)) {
    out.push({ path: p, message: `expected a fraction in [0, 1], got ${v}`, level: "warn" });
  }
};

const int: Validator = (v, p, out) => {
  num(v, p, out);
  if (typeof v === "number" && Number.isFinite(v) && !Number.isInteger(v)) {
    out.push({ path: p, message: `expected an integer, got ${v}`, level: "warn" });
  }
};

function oneOf(values: readonly string[]): Validator {
  return (v, p, out) => {
    if (typeof v !== "string") return expected(p, `one of ${values.join(", ")}`, v, out);
    if (!values.includes(v)) out.push({ path: p, message: `unknown value "${v}", expected one of ${values.join(", ")}`, level: "warn" });
  };
}

function nullable(inner: Validator): Validator {
  return (v, p, out) => {
    if (v !== null) inner(v, p, out);
  };
}

function arr(inner: Validator): Validator {
  return (v, p, out) => {
    if (!Array.isArray(v)) return expected(p, "array", v, out);
    v.forEach((item, i) => inner(item, `${p}[${i}]`, out));
  };
}

function record(inner: Validator, keys?: Validator): Validator {
  return (v, p, out) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return expected(p, "object", v, out);
    for (const [k, item] of Object.entries(v)) {
      keys?.(k, `${p}.${k} (key)`, out);
      inner(item, `${p}.${k}`, out);
    }
  };
}

type Shape = Record<string, Validator | { optional: Validator }>;

const optional = (v: Validator) => ({ optional: v });

function obj(shape: Shape): Validator {
  return (v, p, out) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return expected(p, "object", v, out);
    const o = v as Record<string, unknown>;
    for (const [key, rule] of Object.entries(shape)) {
      const path = p ? `${p}.${key}` : key;
      if (typeof rule === "function") {
        if (!(key in o) || o[key] === undefined) {
          out.push({ path, message: "missing required field", level: "error" });
          continue;
        }
        rule(o[key], path, out);
      } else if (key in o && o[key] !== undefined) {
        rule.optional(o[key], path, out);
      }
    }
  };
}

function tuple(...items: Validator[]): Validator {
  return (v, p, out) => {
    if (!Array.isArray(v) || v.length !== items.length) return expected(p, `array of length ${items.length}`, v, out);
    items.forEach((rule, i) => rule(v[i], `${p}[${i}]`, out));
  };
}

/* ------------------------------------------------------------------------------------------ */

export const GENERATIONS = ["current", "legacy", "mono"] as const;
export const PREFIXES = ["flagship", "freeform", "mono"] as const;
export const SEVERITIES = ["critical", "major", "minor", "info"] as const;
export const CHECK_KINDS = ["baseline", "gate", "verifier", "monitor"] as const;
export const DISPOSITIONS = ["drop", "trim", "mark", "review", "none"] as const;

const generation = oneOf(GENERATIONS);
const severity = oneOf(SEVERITIES);
const disposition = oneOf(DISPOSITIONS);

const interval: Validator = (v, p, out) => {
  obj({ rate: frac, ciLow: frac, ciHigh: frac, method: str })(v, p, out);
  if (v && typeof v === "object") {
    const i = v as { rate: number; ciLow: number; ciHigh: number };
    if ([i.rate, i.ciLow, i.ciHigh].every((x) => typeof x === "number" && Number.isFinite(x))) {
      if (i.ciLow > i.rate + 1e-9 || i.ciHigh < i.rate - 1e-9) {
        out.push({ path: p, message: `interval does not contain its rate (${i.ciLow}, ${i.rate}, ${i.ciHigh})`, level: "warn" });
      }
    }
  }
};

const headline = obj({
  id: str,
  looksPerfect: str,
  looksPerfectValue: str,
  source: str,
  reality: str,
  realityValue: str,
  checkId: str,
  exampleEpisodeId: optional(str),
});

const metaV = obj({
  generatedAt: str,
  gitSha: optional(str),
  dataset: obj({
    name: str,
    lab: str,
    license: str,
    sources: arr(obj({ label: str, url: str })),
  }),
  snapshot: obj({ bucketListedAt: str, workbenchQueriedAt: str }),
  sample: obj({
    total: int,
    byGeneration: record(int, generation),
    activeInDb: int,
    randomActiveBatch: int,
    description: str,
  }),
  headlines: arr(headline),
});

const checkV = obj({
  id: str,
  name: str,
  kind: oneOf(CHECK_KINDS),
  severity,
  question: str,
  rule: str,
  params: record((v, p, out) => {
    if (!["number", "string", "boolean"].includes(typeof v)) expected(p, "number, string or boolean", v, out);
  }),
  why: str,
  gaming: str,
  disposition,
  dispositionDetail: str,
  implementation: str,
  results: obj({
    byGeneration: record(
      obj({ episodes: int, flagged: int, interval, frameShare: optional(frac) }),
      generation,
    ),
    activeFlagged: int,
    randomActiveFlagged: optional(int),
  }),
  floor: optional(
    obj({
      defectId: str,
      budget: str,
      points: arr(obj({ generation, size: num, unit: str, recall: frac, n: int })),
      summary: str,
    }),
  ),
  audit: optional(
    obj({
      flaggedReviewed: int,
      flaggedConfirmed: int,
      precision: interval,
      controlsReviewed: int,
      controlsWithDefect: int,
      agreement: optional(obj({ kappa: num, ciLow: num, ciHigh: num, raters: arr(str), items: int })),
      summary: str,
    }),
  ),
  exampleEpisodeIds: arr(str),
});

const episodeRowV = obj({
  id: str,
  prefix: oneOf(PREFIXES),
  generation,
  active: nullable(bool),
  sampleGroup: str,
  inRandomActiveBatch: bool,
  frames: int,
  seconds: num,
  task: nullable(str),
  license: nullable(str),
  flags: arr(str),
  monitors: arr(str),
  metrics: record(nullable(num)),
  meckaQa: nullable(record(num)),
  hasDetail: bool,
  explorerUrl: nullable(str),
});

const lr = obj({ left: arr(num), right: arr(num) });

const episodeDetailV: Validator = (v, p, out) => {
  obj({
    id: str,
    fps: num,
    frames: int,
    series: obj({
      t: arr(num),
      headSpeed: arr(num),
      headRotSpeed: arr(num),
      wristSpeedWorld: lr,
      wristSpeedCamera: lr,
      outOfView: lr,
      boneDev: lr,
    }),
    headPathXY: arr(tuple(num, num)),
    events: arr(obj({ checkId: str, startFrame: int, endFrame: int, label: str, severity })),
    keyframes: arr(obj({ frame: int, t: num, image: str, overlay: bool, caption: str, checkId: optional(str) })),
  })(v, p, out);
  // every series has the same length as t
  const s = (v as EpisodeDetail | null)?.series;
  if (s && Array.isArray(s.t)) {
    const n = s.t.length;
    const lengths: [string, unknown][] = [
      ["headSpeed", s.headSpeed],
      ["headRotSpeed", s.headRotSpeed],
      ["wristSpeedWorld.left", s.wristSpeedWorld?.left],
      ["wristSpeedWorld.right", s.wristSpeedWorld?.right],
      ["wristSpeedCamera.left", s.wristSpeedCamera?.left],
      ["wristSpeedCamera.right", s.wristSpeedCamera?.right],
      ["outOfView.left", s.outOfView?.left],
      ["outOfView.right", s.outOfView?.right],
      ["boneDev.left", s.boneDev?.left],
      ["boneDev.right", s.boneDev?.right],
    ];
    for (const [name, a] of lengths) {
      if (Array.isArray(a) && a.length !== n) {
        out.push({ path: `series.${name}`, message: `length ${a.length} differs from series.t length ${n}`, level: "error" });
      }
    }
  }
};

const specV = obj({
  id: str,
  version: str,
  criticalRules: arr(str),
  majorRules: arr(str),
  maxCriticalRate: frac,
  confidence: frac,
  method: str,
  text: str,
});

const decisionV = oneOf(["ship", "no-ship"]);

const batchV = obj({
  batchId: str,
  description: str,
  n: int,
  hours: num,
  spec: specV,
  before: obj({
    flagged: int,
    interval,
    upperBound: frac,
    decision: decisionV,
    byRule: arr(obj({ checkId: str, flagged: int })),
  }),
  dispositions: arr(obj({ checkId: str, action: disposition, episodes: int, hoursRemoved: num, detail: str })),
  after: obj({
    flagged: int,
    interval,
    upperBound: frac,
    decision: decisionV,
    hoursShippable: num,
    hoursHeld: num,
  }),
  stability: obj({
    flipProbability: frac,
    bootstrapReps: int,
    sampleSizes: arr(obj({ trueRate: frac, n: num })),
  }),
  episodeIds: arr(str),
});

const funnelV = obj({
  stages: arr(
    obj({
      id: str,
      label: str,
      hours: num,
      ciLow: optional(num),
      ciHigh: optional(num),
      episodes: optional(int),
      note: str,
      source: str,
    }),
  ),
  losses: arr(obj({ id: str, label: str, hours: num, ciLow: optional(num), ciHigh: optional(num), note: str })),
  caveats: arr(str),
});

const benchmarkV = obj({
  version: str,
  frozenAt: str,
  seed: num,
  manifestSha256: str,
  base: arr(obj({ generation, candidates: int, preExistingFlagged: int, removed: int, used: int })),
  defects: arr(obj({ id: str, label: str, sizes: arr(num), unit: str, description: str })),
  results: arr(
    obj({
      defectId: str,
      checkId: str,
      checkVersion: str,
      generation,
      size: num,
      recall: frac,
      n: int,
      falseAlarmRate: frac,
    }),
  ),
  comparisons: arr(
    obj({
      label: str,
      a: str,
      b: str,
      defectId: str,
      generation,
      size: num,
      aOnly: int,
      bOnly: int,
      both: int,
      neither: int,
      mcnemarP: frac,
    }),
  ),
  notes: arr(str),
});

const auditV = obj({
  reviewers: arr(obj({ id: str, label: str, kind: oneOf(["model", "human"]), model: optional(str), note: str })),
  rubric: arr(obj({ checkId: str, question: str, guidance: str })),
  design: str,
  items: arr(
    obj({
      id: str,
      checkId: str,
      episodeId: str,
      frame: int,
      kind: oneOf(["flagged", "control"]),
      images: arr(str),
      question: str,
      options: arr(str),
      defectOptions: arr(str),
      labels: arr(obj({ reviewer: str, label: str, reason: str })),
    }),
  ),
});

const qaV = obj({
  episodes: int,
  fields: arr(obj({ field: str, definition: str, matched: int, maxAbsDiff: num })),
  blindSpots: arr(obj({ title: str, detail: str })),
  indexStats: obj({
    episodes: int,
    hours: num,
    glitchNonzero: int,
    zeroHandNonzero: int,
    frozenCamNonzero: int,
  }),
});

function run(validator: Validator, value: unknown, root = ""): Issue[] {
  const issues: Issue[] = [];
  validator(value, root, issues);
  return issues;
}

export const validators = {
  meta: (v: unknown) => run(metaV, v),
  checks: (v: unknown) => run(arr(checkV), v, "checks"),
  episodes: (v: unknown) => run(arr(episodeRowV), v, "episodes"),
  episodeDetail: (v: unknown) => run(episodeDetailV, v),
  batch: (v: unknown) => run(batchV, v),
  funnel: (v: unknown) => run(funnelV, v),
  benchmark: (v: unknown) => run(benchmarkV, v),
  audit: (v: unknown) => run(auditV, v),
  qaReproduction: (v: unknown) => run(qaV, v),
};

/** Map from data file to its validator and contract type, for loaders and tests. */
export interface FileTypes {
  "meta.json": Meta;
  "checks.json": Check[];
  "episodes.json": EpisodeRow[];
  "batch.json": BatchReport;
  "funnel.json": Funnel;
  "benchmark.json": Benchmark;
  "audit.json": AuditSet;
  "qa_reproduction.json": QaReproduction;
}

export const FILE_VALIDATORS: { [K in keyof FileTypes]: (v: unknown) => Issue[] } = {
  "meta.json": validators.meta,
  "checks.json": validators.checks,
  "episodes.json": validators.episodes,
  "batch.json": validators.batch,
  "funnel.json": validators.funnel,
  "benchmark.json": validators.benchmark,
  "audit.json": validators.audit,
  "qa_reproduction.json": validators.qaReproduction,
};

/**
 * Cross-file consistency: ids that one file references must exist in another.
 * Returns human-readable problems; empty means consistent.
 */
export function crossCheck(files: {
  meta: Meta;
  checks: Check[];
  episodes: EpisodeRow[];
  batch: BatchReport;
  benchmark: Benchmark;
  audit: AuditSet;
}): string[] {
  const problems: string[] = [];
  const checkIds = new Set(files.checks.map((c) => c.id));
  const episodeIds = new Set(files.episodes.map((e) => e.id));

  if (checkIds.size !== files.checks.length) problems.push("checks.json has duplicate check ids");
  if (episodeIds.size !== files.episodes.length) problems.push("episodes.json has duplicate episode ids");

  for (const h of files.meta.headlines) {
    if (!checkIds.has(h.checkId)) problems.push(`meta.headlines ${h.id} links to unknown check ${h.checkId}`);
    if (h.exampleEpisodeId && !episodeIds.has(h.exampleEpisodeId)) {
      problems.push(`meta.headlines ${h.id} names unknown episode ${h.exampleEpisodeId}`);
    }
  }
  for (const c of files.checks) {
    for (const id of c.exampleEpisodeIds) if (!episodeIds.has(id)) problems.push(`check ${c.id} example ${id} is not in episodes.json`);
  }
  for (const e of files.episodes) {
    for (const f of [...e.flags, ...e.monitors]) if (!checkIds.has(f)) problems.push(`episode ${e.id} references unknown check ${f}`);
  }
  const spec = files.batch.spec;
  for (const id of [...spec.criticalRules, ...spec.majorRules]) {
    if (!checkIds.has(id)) problems.push(`spec rule ${id} is not a check`);
  }
  for (const r of files.batch.before.byRule) if (!checkIds.has(r.checkId)) problems.push(`batch.before.byRule names unknown check ${r.checkId}`);
  for (const d of files.batch.dispositions) if (!checkIds.has(d.checkId)) problems.push(`batch.dispositions names unknown check ${d.checkId}`);
  for (const id of files.batch.episodeIds) if (!episodeIds.has(id)) problems.push(`batch episode ${id} is not in episodes.json`);
  if (files.batch.episodeIds.length !== files.batch.n) {
    problems.push(`batch.episodeIds has ${files.batch.episodeIds.length} ids but batch.n is ${files.batch.n}`);
  }
  const inBatch = files.episodes.filter((e) => e.inRandomActiveBatch).length;
  if (inBatch !== files.batch.n) problems.push(`${inBatch} episodes are marked inRandomActiveBatch but batch.n is ${files.batch.n}`);

  for (const r of files.benchmark.results) {
    if (!files.benchmark.defects.some((d) => d.id === r.defectId)) problems.push(`benchmark result names unknown defect ${r.defectId}`);
  }
  const reviewerIds = new Set(files.audit.reviewers.map((r) => r.id));
  for (const item of files.audit.items) {
    if (!checkIds.has(item.checkId)) problems.push(`audit item ${item.id} names unknown check ${item.checkId}`);
    for (const opt of item.defectOptions) if (!item.options.includes(opt)) problems.push(`audit item ${item.id} defect option "${opt}" is not an option`);
    for (const l of item.labels) {
      if (!reviewerIds.has(l.reviewer)) problems.push(`audit item ${item.id} has a label from unknown reviewer ${l.reviewer}`);
      if (!item.options.includes(l.label)) problems.push(`audit item ${item.id} label "${l.label}" is not an option`);
    }
    if (item.images.length === 0) problems.push(`audit item ${item.id} has no image`);
  }
  return problems;
}
