/**
 * Ship decision logic on top of batch.json: the published decision, and the live what-if that
 * recomputes it from the batch counts for any limit and confidence.
 */
import type { BatchReport } from "../data/types";
import { type DecisionResult, decide, flipProbabilityExact, inferDenominator, sampleSizeFor } from "./stats";

export interface Denominators {
  before: number;
  after: number;
  /** true when the after denominator was recovered from the published interval */
  afterInferred: boolean;
}

/**
 * Denominators behind the before and after rates. The before rate is over the batch. The after
 * rate may exclude held episodes, so its denominator is recovered from the published Wilson
 * interval when possible, and falls back to the batch size otherwise.
 */
export function batchDenominators(batch: BatchReport): Denominators {
  const before = inferDenominator(batch.before.flagged, batch.before.interval, batch.n) ?? batch.n;
  const after = inferDenominator(batch.after.flagged, batch.after.interval, batch.n);
  return { before, after: after ?? batch.n, afterInferred: after !== null };
}

export interface Evaluation {
  maxRate: number;
  confidence: number;
  before: DecisionResult & { flip: number };
  after: DecisionResult & { flip: number };
  denominators: Denominators;
}

/** Recompute both decisions for a limit and confidence from the published counts. */
export function evaluateBatch(batch: BatchReport, maxRate: number, confidence: number): Evaluation {
  const d = batchDenominators(batch);
  const before = decide(batch.before.flagged, d.before, maxRate, confidence);
  const after = decide(batch.after.flagged, d.after, maxRate, confidence);
  return {
    maxRate,
    confidence,
    before: { ...before, flip: flipProbabilityExact(batch.before.flagged, d.before, maxRate, confidence) },
    after: { ...after, flip: flipProbabilityExact(batch.after.flagged, d.after, maxRate, confidence) },
    denominators: d,
  };
}

/** True when the recomputation at the frozen spec reproduces the published bounds and calls. */
export function reproducesPublished(batch: BatchReport, tolerance = 1e-3): boolean {
  const e = evaluateBatch(batch, batch.spec.maxCriticalRate, batch.spec.confidence);
  return (
    Math.abs(e.before.upperBound - batch.before.upperBound) <= tolerance &&
    Math.abs(e.after.upperBound - batch.after.upperBound) <= tolerance &&
    e.before.decision === batch.before.decision &&
    e.after.decision === batch.after.decision
  );
}

/**
 * Which call the published flip probability describes. The contract does not say, so pick the
 * call whose exact flip probability at the frozen spec is closer to the published bootstrap value.
 */
export function flipAttribution(batch: BatchReport): "before" | "after" {
  const e = evaluateBatch(batch, batch.spec.maxCriticalRate, batch.spec.confidence);
  const p = batch.stability.flipProbability;
  return Math.abs(e.after.flip - p) <= Math.abs(e.before.flip - p) ? "after" : "before";
}

/** Sample sizes for the planner at any limit and confidence. */
export function planSampleSizes(trueRates: number[], maxRate: number, confidence: number): { trueRate: number; n: number }[] {
  return trueRates.map((trueRate) => ({ trueRate, n: sampleSizeFor(trueRate, maxRate, confidence) }));
}

/** The smallest limit (to 0.1 percentage points) at which a count ships at this confidence. */
export function limitToShip(flagged: number, n: number, confidence: number): number {
  const up = decide(flagged, n, 1, confidence).upperBound;
  return Math.ceil(up * 1000 - 1e-9) / 1000;
}
