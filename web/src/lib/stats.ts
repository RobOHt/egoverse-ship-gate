/**
 * Statistics used by the ship gate UI. Pure functions, no dependencies.
 *
 * Intervals follow the data contract: rates and bounds are fractions in [0, 1], and each
 * interval names its method ("wilson", "clopper-pearson", "bootstrap").
 */
import type { Interval } from "../data/types";

/* ------------------------------------------------------------------------------------------ */
/* Normal distribution                                                                        */
/* ------------------------------------------------------------------------------------------ */

/**
 * Inverse standard normal CDF (Acklam's rational approximation, relative error below 1.2e-9).
 * normalQuantile(0.975) = 1.959964.
 */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) {
    if (p === 0) return -Infinity;
    if (p === 1) return Infinity;
    return NaN;
  }
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const phigh = 1 - plow;
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > phigh) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/* ------------------------------------------------------------------------------------------ */
/* Gamma and beta functions                                                                   */
/* ------------------------------------------------------------------------------------------ */

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Natural log of the gamma function (Lanczos, g = 7), for x > 0. */
export function logGamma(x: number): number {
  if (x < 0.5) {
    // reflection formula
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  const z = x - 1;
  let s = LANCZOS[0];
  for (let i = 1; i < 9; i++) s += LANCZOS[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(s);
}

/** Continued fraction for the incomplete beta function (modified Lentz). */
function betaContinuedFraction(a: number, b: number, x: number): number {
  const MAX_ITER = 500;
  const EPS = 1e-15;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAX_ITER; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
export function betaIncReg(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lbt = logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  const bt = Math.exp(lbt);
  if (x < (a + 1) / (a + b + 2)) return (bt * betaContinuedFraction(a, b, x)) / a;
  return 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b;
}

/** Quantile of the Beta(a, b) distribution, by bisection (monotone, robust). */
export function betaQuantile(p: number, a: number, b: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (betaIncReg(a, b, mid) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-14) break;
  }
  return (lo + hi) / 2;
}

/* ------------------------------------------------------------------------------------------ */
/* Binomial                                                                                   */
/* ------------------------------------------------------------------------------------------ */

export function logChoose(n: number, k: number): number {
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

/** P(X = k) for X ~ Binomial(n, p). */
export function binomPmf(k: number, n: number, p: number): number {
  if (k < 0 || k > n) return 0;
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  return Math.exp(logChoose(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
}

/** P(X <= k) for X ~ Binomial(n, p), by summation. */
export function binomCdf(k: number, n: number, p: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  let s = 0;
  for (let i = 0; i <= k; i++) s += binomPmf(i, n, p);
  return Math.min(1, s);
}

/* ------------------------------------------------------------------------------------------ */
/* Intervals for a proportion                                                                 */
/* ------------------------------------------------------------------------------------------ */

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function wilsonBound(k: number, n: number, z: number, sign: 1 | -1): number {
  const p = k / n;
  const z2 = z * z;
  const center = p + z2 / (2 * n);
  const half = z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return clamp01((center + sign * half) / (1 + z2 / n));
}

/**
 * Two-sided Wilson score interval. `k` may be fractional (used for planning with expected counts).
 * wilson(22, 153) gives 0.0970 to 0.2083.
 */
export function wilson(k: number, n: number, confidence = 0.95): Interval {
  if (!(n > 0)) return { rate: NaN, ciLow: 0, ciHigh: 1, method: "wilson" };
  const z = normalQuantile(1 - (1 - confidence) / 2);
  return {
    rate: k / n,
    ciLow: k <= 0 ? 0 : wilsonBound(k, n, z, -1),
    ciHigh: k >= n ? 1 : wilsonBound(k, n, z, 1),
    method: "wilson",
  };
}

/** One-sided Wilson upper bound at the given confidence (z = normalQuantile(confidence)). */
export function wilsonUpper(k: number, n: number, confidence = 0.95): number {
  if (!(n > 0)) return 1;
  if (k >= n) return 1;
  return wilsonBound(Math.max(0, k), n, normalQuantile(confidence), 1);
}

/** Two-sided Clopper-Pearson (exact) interval. clopperPearson(5, 5).ciLow = 0.478. */
export function clopperPearson(k: number, n: number, confidence = 0.95): Interval {
  if (!(n > 0)) return { rate: NaN, ciLow: 0, ciHigh: 1, method: "clopper-pearson" };
  const alpha = 1 - confidence;
  return {
    rate: k / n,
    ciLow: k <= 0 ? 0 : betaQuantile(alpha / 2, k, n - k + 1),
    ciHigh: k >= n ? 1 : betaQuantile(1 - alpha / 2, k + 1, n - k),
    method: "clopper-pearson",
  };
}

/** One-sided Clopper-Pearson upper bound. */
export function clopperPearsonUpper(k: number, n: number, confidence = 0.95): number {
  if (!(n > 0)) return 1;
  if (k >= n) return 1;
  return betaQuantile(confidence, k + 1, n - k);
}

/* ------------------------------------------------------------------------------------------ */
/* Agreement                                                                                  */
/* ------------------------------------------------------------------------------------------ */

/**
 * Cohen's kappa between two raters over the same items. Labels can be any comparable values.
 * Returns NaN when there are no items or when chance agreement is 1 (both raters used one
 * and the same label for every item), where kappa is undefined.
 */
export function cohenKappa<T>(a: readonly T[], b: readonly T[]): number {
  if (a.length !== b.length) throw new Error("cohenKappa: raters must label the same items");
  const n = a.length;
  if (n === 0) return NaN;
  const countA = new Map<T, number>();
  const countB = new Map<T, number>();
  let agree = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) agree++;
    countA.set(a[i], (countA.get(a[i]) ?? 0) + 1);
    countB.set(b[i], (countB.get(b[i]) ?? 0) + 1);
  }
  const po = agree / n;
  let pe = 0;
  for (const [cat, ca] of countA) pe += (ca / n) * ((countB.get(cat) ?? 0) / n);
  if (Math.abs(1 - pe) < 1e-12) return NaN;
  return (po - pe) / (1 - pe);
}

/** Deterministic PRNG (mulberry32), so bootstrap results are stable across renders. */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Linear-interpolation quantile (type 7) of a sorted array. */
export function quantileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export interface KappaResult {
  kappa: number;
  ciLow: number;
  ciHigh: number;
  items: number;
  method: string;
}

/** Cohen's kappa with a percentile bootstrap CI over items. */
export function kappaWithBootstrap<T>(
  a: readonly T[],
  b: readonly T[],
  { reps = 2000, seed = 7, confidence = 0.95 }: { reps?: number; seed?: number; confidence?: number } = {},
): KappaResult {
  const kappa = cohenKappa(a, b);
  const n = a.length;
  if (n < 2 || Number.isNaN(kappa)) return { kappa, ciLow: NaN, ciHigh: NaN, items: n, method: "bootstrap" };
  const rand = mulberry32(seed);
  const stats: number[] = [];
  const ra: T[] = new Array(n);
  const rb: T[] = new Array(n);
  for (let r = 0; r < reps; r++) {
    for (let i = 0; i < n; i++) {
      const j = Math.floor(rand() * n);
      ra[i] = a[j];
      rb[i] = b[j];
    }
    const k = cohenKappa(ra, rb);
    if (!Number.isNaN(k)) stats.push(k);
  }
  stats.sort((x, y) => x - y);
  const alpha = 1 - confidence;
  return {
    kappa,
    ciLow: quantileSorted(stats, alpha / 2),
    ciHigh: quantileSorted(stats, 1 - alpha / 2),
    items: n,
    method: "bootstrap",
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Paired comparison                                                                          */
/* ------------------------------------------------------------------------------------------ */

/**
 * Exact two-sided McNemar test on the discordant pairs (aOnly, bOnly).
 * p = min(1, 2 * P(X <= min(b, c))) with X ~ Binomial(b + c, 1/2).
 */
export function mcnemarExact(aOnly: number, bOnly: number): number {
  const n = aOnly + bOnly;
  if (n === 0) return 1;
  return Math.min(1, 2 * binomCdf(Math.min(aOnly, bOnly), n, 0.5));
}

/* ------------------------------------------------------------------------------------------ */
/* Ship rule, stability and planning                                                          */
/* ------------------------------------------------------------------------------------------ */

export type Decision = "ship" | "no-ship";

export interface DecisionResult {
  flagged: number;
  n: number;
  interval: Interval;
  upperBound: number;
  decision: Decision;
}

/** Ship when the one-sided Wilson upper bound of the critical rate is at or below the limit. */
export function decide(flagged: number, n: number, maxRate: number, confidence: number): DecisionResult {
  const upperBound = wilsonUpper(flagged, n, confidence);
  return {
    flagged,
    n,
    interval: wilson(flagged, n, 0.95),
    upperBound,
    decision: upperBound <= maxRate + 1e-12 ? "ship" : "no-ship",
  };
}

/**
 * Largest flagged count that still ships for a batch of n, or -1 if even zero fails.
 * The upper bound increases with the count, so the ship region is 0..threshold.
 */
export function shipThreshold(n: number, maxRate: number, confidence: number): number {
  if (decide(0, n, maxRate, confidence).decision === "no-ship") return -1;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (decide(mid, n, maxRate, confidence).decision === "ship") lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Probability that the decision differs from the observed one if the batch is redrawn with
 * replacement. A bootstrap draw of n episodes from the batch has Binomial(n, k/n) flagged
 * episodes, so this is the exact limit of the bootstrap share as the number of draws grows.
 */
export function flipProbabilityExact(flagged: number, n: number, maxRate: number, confidence: number): number {
  if (!(n > 0)) return NaN;
  const observed = decide(flagged, n, maxRate, confidence).decision;
  const t = shipThreshold(n, maxRate, confidence);
  const p = flagged / n;
  // P(J <= t) is the chance a redraw ships.
  const pShip = t < 0 ? 0 : binomCdf(t, n, p);
  return observed === "ship" ? 1 - pShip : pShip;
}

/** Bootstrap estimate of the same flip probability, for comparison with the pipeline's value. */
export function flipProbabilityBootstrap(
  flagged: number,
  n: number,
  maxRate: number,
  confidence: number,
  reps = 10000,
  seed = 11,
): number {
  const observed = decide(flagged, n, maxRate, confidence).decision;
  const t = shipThreshold(n, maxRate, confidence);
  const rand = mulberry32(seed);
  const p = flagged / n;
  let flips = 0;
  for (let r = 0; r < reps; r++) {
    let j = 0;
    for (let i = 0; i < n; i++) if (rand() < p) j++;
    const d: Decision = j <= t ? "ship" : "no-ship";
    if (d !== observed) flips++;
  }
  return flips / reps;
}

/**
 * Smallest batch size n at which a true critical rate `trueRate` is expected to clear the limit,
 * i.e. the one-sided Wilson upper bound at the expected count n * trueRate is at or below
 * maxRate. Returns Infinity when trueRate >= maxRate.
 */
export function sampleSizeFor(trueRate: number, maxRate: number, confidence: number): number {
  if (!(trueRate >= 0) || !(maxRate > 0) || trueRate >= maxRate) return Infinity;
  const clears = (n: number) => wilsonUpper(trueRate * n, n, confidence) <= maxRate;
  let hi = 1;
  while (!clears(hi)) {
    hi *= 2;
    if (hi > 1e9) return Infinity;
  }
  let lo = Math.max(1, Math.floor(hi / 2));
  if (clears(lo)) return lo;
  // clears(lo) is false, clears(hi) is true
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (clears(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Infer the denominator behind a published Wilson interval. Used for the after-disposition
 * rate, whose denominator may exclude held episodes. Returns null when nothing matches.
 */
export function inferDenominator(flagged: number, interval: Interval, maxN: number): number | null {
  if (!/wilson/i.test(interval.method)) return null;
  let best: number | null = null;
  let bestErr = Infinity;
  for (let n = Math.max(1, Math.ceil(flagged)); n <= Math.max(maxN, flagged); n++) {
    const w = wilson(flagged, n, 0.95);
    const err = Math.abs(w.ciLow - interval.ciLow) + Math.abs(w.ciHigh - interval.ciHigh);
    if (err < bestErr) {
      bestErr = err;
      best = n;
    }
  }
  return bestErr < 2e-3 ? best : null;
}
