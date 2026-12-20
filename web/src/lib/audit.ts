/**
 * Audit statistics, recomputed live from the published model labels and the visitor's own labels.
 *
 * Precision under model adjudication counts a flagged item as a real defect only when every
 * model reviewer chose a defect answer, so a disagreement counts against the check.
 * Kappa is computed on the defect call (defect or not), which is what precision depends on.
 */
import type { AuditItem, AuditSet, Interval } from "../data/types";
import { type KappaResult, clopperPearson, cohenKappa, kappaWithBootstrap } from "./stats";

export interface VisitorLabel {
  label: string;
  at: string;
}
export type VisitorLabels = Record<string, VisitorLabel>;

export const VISITOR = "you";

export function labelOf(item: AuditItem, reviewerId: string): string | undefined {
  return item.labels.find((l) => l.reviewer === reviewerId)?.label;
}

export function isDefect(item: AuditItem, label: string | undefined): boolean | undefined {
  if (label === undefined) return undefined;
  return item.defectOptions.includes(label);
}

export function modelReviewers(audit: AuditSet) {
  return audit.reviewers.filter((r) => r.kind === "model");
}

export interface RaterAgreement {
  raterA: string;
  raterB: string;
  kappa: number;
  ciLow: number;
  ciHigh: number;
  items: number;
}

export interface CheckAuditStats {
  checkId: string;
  items: number;
  flagged: number;
  controls: number;
  models: {
    reviewed: number;
    confirmed: number;
    disagreements: number;
    precision: Interval;
    controlsReviewed: number;
    controlsWithDefect: number;
  };
  visitor: {
    labelled: number;
    flaggedLabelled: number;
    confirmed: number;
    precision: Interval | null;
    controlsLabelled: number;
    controlsWithDefect: number;
  };
  modelAgreement: RaterAgreement | null;
  visitorAgreement: RaterAgreement[];
}

function agreement(items: AuditItem[], a: (i: AuditItem) => boolean | undefined, b: (i: AuditItem) => boolean | undefined, names: [string, string], reps: number): RaterAgreement {
  const xa: boolean[] = [];
  const xb: boolean[] = [];
  for (const item of items) {
    const va = a(item);
    const vb = b(item);
    if (va === undefined || vb === undefined) continue;
    xa.push(va);
    xb.push(vb);
  }
  let r: KappaResult;
  if (reps > 0) r = kappaWithBootstrap(xa, xb, { reps, seed: 7 });
  else r = { kappa: xa.length ? cohenKappa(xa, xb) : NaN, ciLow: NaN, ciHigh: NaN, items: xa.length, method: "none" };
  return { raterA: names[0], raterB: names[1], kappa: r.kappa, ciLow: r.ciLow, ciHigh: r.ciHigh, items: xa.length };
}

/** Per-check statistics. `bootstrapReps` = 0 skips the kappa CIs (used for quick previews). */
export function auditStatsByCheck(audit: AuditSet, visitor: VisitorLabels, bootstrapReps = 1000): CheckAuditStats[] {
  const models = modelReviewers(audit);
  const checkIds = [...new Set(audit.items.map((i) => i.checkId))];
  return checkIds.map((checkId) => {
    const items = audit.items.filter((i) => i.checkId === checkId);
    const flagged = items.filter((i) => i.kind === "flagged");
    const controls = items.filter((i) => i.kind === "control");
    const modelDefect = (item: AuditItem, reviewerId: string) => isDefect(item, labelOf(item, reviewerId));
    const allModels = (item: AuditItem): boolean | undefined => {
      const calls = models.map((m) => modelDefect(item, m.id));
      if (calls.length === 0 || calls.some((c) => c === undefined)) return undefined;
      return calls.every(Boolean);
    };
    const reviewed = flagged.filter((i) => allModels(i) !== undefined);
    const confirmed = reviewed.filter((i) => allModels(i) === true).length;
    const disagreements = reviewed.filter((i) => new Set(models.map((m) => modelDefect(i, m.id))).size > 1).length;
    const controlsReviewed = controls.filter((i) => allModels(i) !== undefined);

    const visitorDefect = (item: AuditItem) => isDefect(item, visitor[item.id]?.label);
    const vFlagged = flagged.filter((i) => visitor[i.id]);
    const vControls = controls.filter((i) => visitor[i.id]);
    const vConfirmed = vFlagged.filter((i) => visitorDefect(i) === true).length;

    const modelAgreement =
      models.length >= 2
        ? agreement(items, (i) => modelDefect(i, models[0].id), (i) => modelDefect(i, models[1].id), [models[0].id, models[1].id], bootstrapReps)
        : null;
    const visitorAgreement = models.map((m) => agreement(items, visitorDefect, (i) => modelDefect(i, m.id), [VISITOR, m.id], bootstrapReps));

    return {
      checkId,
      items: items.length,
      flagged: flagged.length,
      controls: controls.length,
      models: {
        reviewed: reviewed.length,
        confirmed,
        disagreements,
        precision: clopperPearson(confirmed, reviewed.length),
        controlsReviewed: controlsReviewed.length,
        controlsWithDefect: controlsReviewed.filter((i) => allModels(i) === true).length,
      },
      visitor: {
        labelled: vFlagged.length + vControls.length,
        flaggedLabelled: vFlagged.length,
        confirmed: vConfirmed,
        precision: vFlagged.length > 0 ? clopperPearson(vConfirmed, vFlagged.length) : null,
        controlsLabelled: vControls.length,
        controlsWithDefect: vControls.filter((i) => visitorDefect(i) === true).length,
      },
      modelAgreement,
      visitorAgreement,
    };
  });
}

/** Cheap stable fingerprint of an audit set, so stored labels never attach to different items. */
export function auditFingerprint(audit: AuditSet): string {
  let h = 0x811c9dc5;
  for (const item of audit.items) {
    const s = `${item.id}|${item.checkId}|${item.episodeId}|${item.frame}|${item.images.join(",")};`;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return h.toString(16).padStart(8, "0");
}

/** The visitor's labels as a downloadable JSON document. */
export function exportLabels(audit: AuditSet, visitor: VisitorLabels, dataGeneratedAt: string) {
  const stats = auditStatsByCheck(audit, visitor, 0);
  return {
    exportedAt: new Date().toISOString(),
    source: "EgoVerse Ship Gate, audit page",
    dataGeneratedAt,
    auditFingerprint: auditFingerprint(audit),
    labels: audit.items
      .filter((i) => visitor[i.id])
      .map((i) => ({
        itemId: i.id,
        checkId: i.checkId,
        episodeId: i.episodeId,
        frame: i.frame,
        label: visitor[i.id].label,
        defect: isDefect(i, visitor[i.id].label) ?? null,
        labelledAt: visitor[i.id].at,
      })),
    summary: stats.map((s) => ({
      checkId: s.checkId,
      flaggedLabelled: s.visitor.flaggedLabelled,
      confirmed: s.visitor.confirmed,
      precision: s.visitor.precision,
      controlsLabelled: s.visitor.controlsLabelled,
      controlsWithDefect: s.visitor.controlsWithDefect,
      kappaWithModels: s.visitorAgreement.map((a) => ({ reviewer: a.raterB, kappa: Number.isFinite(a.kappa) ? a.kappa : null, items: a.items })),
    })),
  };
}
