"""The ship spec, dispositions and the per-batch ship report.

The decision rule is the spec's: ship when the one-sided Wilson upper bound of the share of episodes
failing a critical rule is at or below ``maxCriticalRate`` at ``confidence``. Dispositions are applied in
the spec's order, and the remediated episodes are re-checked, so the "after" numbers are measured
rather than assumed.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np
import yaml

from . import geometry as geo
from . import signals, stats
from .analyze import EpisodeRecord
from .checks import RUNNERS
from .io import Episode

SPEC_DIR = Path(__file__).resolve().parent.parent / "spec"
DEFAULT_SPEC = SPEC_DIR / "egocentric-manipulation.v1.yaml"


@dataclass
class Spec:
    raw: dict
    text: str

    @property
    def critical(self) -> list[str]:
        return list(self.raw["criticalRules"])

    @property
    def major(self) -> list[str]:
        return list(self.raw.get("majorRules", []))

    @property
    def max_rate(self) -> float:
        return float(self.raw["maxCriticalRate"])

    @property
    def confidence(self) -> float:
        return float(self.raw["confidence"])

    def to_json(self) -> dict:
        return {"id": self.raw["id"], "version": self.raw["version"], "criticalRules": self.critical,
                "majorRules": self.major, "maxCriticalRate": self.max_rate, "confidence": self.confidence,
                "method": self.raw["method"], "text": self.text}


def load_spec(path: str | Path = DEFAULT_SPEC) -> Spec:
    text = Path(path).read_text(encoding="utf-8")
    return Spec(yaml.safe_load(text), text)


def slice_episode(ep: Episode, a: int, b: int) -> Episode:
    """A view of frames [a, b) as an episode of its own (for re-checking remediated segments)."""
    sl = slice(a, b)
    return Episode(
        id=f"{ep.id}[{a}:{b}]", subset=ep.subset, prefix=ep.prefix, generation=ep.generation, T=b - a, fps=ep.fps,
        K=ep.K, head=ep.head[sl], kp={s: (v[sl] if v is not None else None) for s, v in ep.kp.items()},
        wrist={s: (v[sl] if v is not None else None) for s, v in ep.wrist.items()},
        ee={s: (v[sl] if v is not None else None) for s, v in ep.ee.items()}, annotations=[], attrs=ep.attrs,
        path=ep.path, attr_keys=ep.attr_keys,
    )


@dataclass
class Remedy:
    status: str = "ship"  # ship, held or dropped
    removed: np.ndarray | None = None
    cuts: list[int] = field(default_factory=list)
    by_rule: dict = field(default_factory=dict)  # check id -> frames removed by that rule


def apply_dispositions(rec: EpisodeRecord, spec: Spec) -> Remedy:
    r = Remedy(removed=np.zeros(rec.T, bool))
    for d in spec.raw["dispositions"]:
        cid, action = d["check"], d["action"]
        if cid not in rec.flags or r.status != "ship":
            continue
        remaining = int((~r.removed).sum())
        if action in ("drop", "mark"):
            r.status = "dropped" if action == "drop" else "held"
            r.by_rule[cid] = remaining
        elif action == "trim":
            mask = rec.mask(cid)
            if d.get("mode") == "split":
                r.cuts.extend(np.flatnonzero(mask).tolist())
                r.by_rule[cid] = 0
                continue
            new = geo.dilate(mask, int(d.get("marginFrames", 0))) & ~r.removed
            share = float((r.removed | new).mean()) if rec.T else 0.0
            if d.get("dropAboveShare") is not None and share > float(d["dropAboveShare"]):
                r.status = "dropped"
                r.by_rule[cid] = remaining
            else:
                r.removed |= new
                r.by_rule[cid] = int(new.sum())
        elif action == "review":
            r.by_rule[cid] = 0
    return r


def segments(rec_T: int, remedy: Remedy) -> list[tuple[int, int]]:
    keep = ~remedy.removed
    out = []
    cuts = sorted(set(remedy.cuts))
    for s, n in geo.runs(keep):
        a, b = s, s + n
        inner = [c for c in cuts if a < c < b]
        bounds = [a] + inner + [b]
        out.extend((x, y) for x, y in zip(bounds[:-1], bounds[1:]) if y - x >= 2)
    return out


def recheck(ep: Episode, segs: list[tuple[int, int]], rules: list[str]) -> list[str]:
    """Critical rules that still fail on any remediated segment."""
    failing = set()
    for a, b in segs:
        seg = slice_episode(ep, a, b)
        sig = signals.compute(seg)
        for cid in rules:
            if RUNNERS[cid](seg, sig, None).flagged:
                failing.add(cid)
    return sorted(failing)


def batch_report(records: list[EpisodeRecord], batch_ids: list[str], spec: Spec,
                 loader: Callable[[str], Episode], batch_id: str, description: str) -> dict:
    by_id = {r.id: r for r in records}
    batch = [by_id[i] for i in batch_ids]
    n = len(batch)
    hours = sum(r.seconds for r in batch) / 3600
    crit = np.array([any(c in r.flags for c in spec.critical) for r in batch], int)
    anyg = np.array([any(c in r.flags for c in spec.critical + spec.major) for r in batch], int)
    k = int(crit.sum())
    ub, decision = stats.decide(k, n, spec.max_rate, spec.confidence)
    before = {
        "flagged": k,
        "interval": stats.wilson(k, n).to_json(),
        "upperBound": ub,
        "decision": decision,
        "byRule": [{"checkId": c, "flagged": int(sum(c in r.flags for r in batch))} for c in spec.critical + spec.major],
        "anyGate": {"flagged": int(anyg.sum()), "interval": stats.wilson(int(anyg.sum()), n).to_json(),
                    "rules": spec.critical + spec.major},
    }
    # ---- dispositions
    remedies = {r.id: apply_dispositions(r, spec) for r in batch}
    disp = []
    for d in spec.raw["dispositions"]:
        cid = d["check"]
        eps = [r for r in batch if cid in remedies[r.id].by_rule]
        frames = sum(remedies[r.id].by_rule[cid] for r in eps)
        hrs = sum(remedies[r.id].by_rule[cid] / r.fps for r in eps) / 3600
        action = d["action"]
        if action == "trim" and d.get("mode") == "split":
            detail = f"split {len(eps)} episode{'s' if len(eps) != 1 else ''} at the jump frame; no frames removed"
        elif action == "trim":
            detail = (f"removed {frames} frames ({d.get('marginFrames', 0)} frame margin) from {len(eps)} episode"
                      f"{'s' if len(eps) != 1 else ''}")
            if d.get("dropAboveShare") is not None:
                nd = sum(1 for r in eps if remedies[r.id].status == "dropped")
                detail += f"; {nd} dropped for losing more than {int(100 * d['dropAboveShare'])}%"
        elif action == "mark":
            detail = f"held {len(eps)} episode{'s' if len(eps) != 1 else ''} from egocentric-action deliveries"
        elif action == "drop":
            detail = f"dropped {len(eps)} episode{'s' if len(eps) != 1 else ''}"
        else:
            detail = f"queued {len(eps)} episode{'s' if len(eps) != 1 else ''} for review; nothing removed"
        disp.append({"checkId": cid, "action": action, "episodes": len(eps), "hoursRemoved": hrs, "detail": detail})
    # ---- re-check the remediated episodes
    shipped = [r for r in batch if remedies[r.id].status == "ship"]
    still = []
    kept_s = 0.0
    recheck_log = {}
    for r in shipped:
        rem = remedies[r.id]
        segs = segments(r.T, rem)
        kept_s += sum(b - a for a, b in segs) / r.fps
        if rem.removed.any() or rem.cuts:
            fails = recheck(loader(r.id), segs, spec.critical)
            recheck_log[r.id] = {"segments": segs, "failing": fails}
            if fails:
                still.append(r.id)
        elif any(c in r.flags for c in spec.critical):
            still.append(r.id)
    n_after = len(shipped)
    k_after = len(still)
    ub_a, dec_a = stats.decide(k_after, n_after, spec.max_rate, spec.confidence)
    held_h = sum(r.seconds for r in batch if remedies[r.id].status != "ship") / 3600
    after = {
        "flagged": k_after,
        "interval": stats.wilson(k_after, n_after).to_json(),
        "upperBound": ub_a,
        "decision": dec_a,
        "hoursShippable": kept_s / 3600,
        "hoursHeld": held_h,
        "episodes": n_after,
    }
    boot = spec.raw.get("bootstrap", {})
    reps, seed = int(boot.get("reps", 10000)), int(boot.get("seed", 0))
    flip = stats.flip_probability(crit, spec.max_rate, spec.confidence, reps=reps, seed=seed)
    sizes = [{"trueRate": p, "n": stats.sample_size(p, spec.max_rate, spec.confidence)}
             for p in spec.raw.get("sampleSizePlanning", {}).get("trueRates", [])]
    return {
        "batchId": batch_id,
        "description": description,
        "n": n,
        "hours": hours,
        "spec": spec.to_json(),
        "before": before,
        "dispositions": disp,
        "after": after,
        "stability": {"flipProbability": flip, "bootstrapReps": reps, "sampleSizes": sizes},
        "episodeIds": list(batch_ids),
        "_recheck": recheck_log,
        "_remedies": {i: {"status": m.status, "removedFrames": int(m.removed.sum()), "cuts": m.cuts, "byRule": m.by_rule}
                      for i, m in remedies.items() if m.by_rule},
    }
