/**
 * Typed loaders for the pipeline's JSON files. Each file is fetched once per page load,
 * relative to the site's base URL, and checked against the data contract before use.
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
import { type Issue, validators } from "./validate";

export type DataErrorKind = "network" | "http" | "parse" | "contract";

export class DataError extends Error {
  readonly file: string;
  readonly kind: DataErrorKind;
  readonly status?: number;
  readonly issues: Issue[];

  constructor(file: string, kind: DataErrorKind, message: string, opts: { status?: number; issues?: Issue[] } = {}) {
    super(message);
    this.name = "DataError";
    this.file = file;
    this.kind = kind;
    this.status = opts.status;
    this.issues = opts.issues ?? [];
  }
}

/** Base URL of the data folder, e.g. "/egoverse-ship-gate/data/". */
export function dataBase(): string {
  const base = import.meta.env?.BASE_URL ?? "/";
  return `${base.endsWith("/") ? base : `${base}/`}data/`;
}

/** URL of a file inside data/, e.g. dataUrl("frames/x.jpg"). */
export function dataUrl(rel: string): string {
  return dataBase() + rel.replace(/^\.?\//, "");
}

async function fetchJson(rel: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(dataUrl(rel));
  } catch (e) {
    throw new DataError(rel, "network", `Could not reach data/${rel}. Check the connection and try again.`);
  }
  if (!res.ok) {
    const hint = res.status === 404 ? " The file is not published in this build." : "";
    throw new DataError(rel, "http", `data/${rel} returned HTTP ${res.status}.${hint}`, { status: res.status });
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    const looksHtml = text.trimStart().startsWith("<");
    const hint = looksHtml
      ? " The server sent a web page instead, which usually means the file is missing."
      : /\bNaN\b|\bInfinity\b/.test(text)
        ? " It contains NaN or Infinity, which JSON does not allow."
        : "";
    throw new DataError(rel, "parse", `data/${rel} is not valid JSON.${hint}`);
  }
}

/**
 * One promise per file. React's use() reads the settled state off the same promise object, so a
 * failed promise stays cached (re-creating it on every render would refetch in a loop) until
 * retryFailed() is called from an error state's retry button.
 */
const cache = new Map<string, Promise<unknown>>();
const failed = new Set<string>();

function load<T>(rel: string, validate: (v: unknown) => Issue[]): Promise<T> {
  const hit = cache.get(rel);
  if (hit) return hit as Promise<T>;
  const p = fetchJson(rel).then((value) => {
    const issues = validate(value);
    const errors = issues.filter((i) => i.level === "error");
    if (errors.length > 0) {
      const first = errors[0];
      const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : "";
      throw new DataError(
        rel,
        "contract",
        `data/${rel} does not match the data contract. At ${first.path || "the top level"}, ${first.message}${more}.`,
        { issues },
      );
    }
    const warnings = issues.filter((i) => i.level === "warn");
    if (warnings.length > 0 && typeof console !== "undefined") {
      console.warn(`data/${rel}: ${warnings.length} contract warning(s)`, warnings.slice(0, 20));
    }
    return value as T;
  });
  p.catch(() => failed.add(rel));
  cache.set(rel, p);
  return p;
}

/** Drop failed loads from the cache, so the next render fetches them again. */
export function retryFailed(): void {
  for (const rel of failed) cache.delete(rel);
  failed.clear();
}

/** Forget every cached file. */
export function clearDataCache(): void {
  cache.clear();
  failed.clear();
}

export const loadMeta = () => load<Meta>("meta.json", validators.meta);
export const loadChecks = () => load<Check[]>("checks.json", validators.checks);
export const loadEpisodes = () => load<EpisodeRow[]>("episodes.json", validators.episodes);
export const loadBatch = () => load<BatchReport>("batch.json", validators.batch);
export const loadFunnel = () => load<Funnel>("funnel.json", validators.funnel);
export const loadBenchmark = () => load<Benchmark>("benchmark.json", validators.benchmark);
export const loadAudit = () => load<AuditSet>("audit.json", validators.audit);
export const loadQaReproduction = () => load<QaReproduction>("qa_reproduction.json", validators.qaReproduction);

/** Episode ids are 24 hex characters; anything else is refused before it reaches a URL. */
export function isEpisodeId(id: string): boolean {
  return /^[0-9a-f]{24}$/i.test(id);
}

export const loadEpisodeDetail = (id: string): Promise<EpisodeDetail> => {
  const rel = `episodes/${id}.json`;
  if (!isEpisodeId(id)) {
    const hit = cache.get(rel);
    if (hit) return hit as Promise<EpisodeDetail>;
    const p = Promise.reject(new DataError(rel, "http", `"${id}" is not an episode id.`, { status: 404 }));
    p.catch(() => undefined);
    cache.set(rel, p);
    return p;
  }
  return load<EpisodeDetail>(rel, validators.episodeDetail);
};
