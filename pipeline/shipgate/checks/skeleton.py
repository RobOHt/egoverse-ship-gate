"""skeleton_break: bones that change length within an episode beyond keypoint noise."""
from __future__ import annotations

import numpy as np

from .. import geometry as geo
from ..io import SIDES, Episode
from ..signals import Signals, bone_break_mask
from .base import CheckResult, CheckSpec, Event

SPEC = CheckSpec(
    id="skeleton_break",
    name="Skeleton break",
    kind="gate",
    severity="major",
    question="Do the hand's bones change length within the episode by more than keypoint noise allows?",
    rule=("For each of the 20 bones of a hand, take its median length over the episode. A frame is broken when "
          "any bone is more than 25% and more than 1 cm off its median. The episode fails when either hand is "
          "broken on more than 2% of its tracked frames."),
    params={"max_rel_dev": 0.25, "min_abs_dev_m": 0.01, "max_frame_share": 0.02},
    why=("One person's bones do not change length, so a skeleton that stretches is a tracking failure, often a "
         "hand truncated at the image edge. The 1 cm floor matters because 25% of the 2 cm little-finger tip is "
         "only 5 mm, inside keypoint noise."),
    gaming=("A fitted hand model of fixed shape passes by construction while still being placed wrongly, so bone "
            "constancy is a proxy for internal consistency, not accuracy. The audit asks whether the drawn "
            "skeleton follows the hand in the video."),
    disposition="review",
    disposition_detail="queue the broken spans for review; the check is major, so it does not block a batch",
    implementation="pipeline/shipgate/checks/skeleton.py",
)


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    p = {**SPEC.params, **(params or {})}
    T = ep.T
    any_mask = np.zeros(T, bool)
    metrics: dict = {}
    events: list[Event] = []
    fracs = []
    detail: dict = {}
    for side in SIDES:
        h = sig.hand(side)
        if h is None or not h.present.any():
            metrics[f"bone_break_{side}_frac"] = None
            continue
        m = bone_break_mask(h, p["max_rel_dev"], p["min_abs_dev_m"])
        frac = float(m[h.present].mean())
        fracs.append(frac)
        metrics[f"bone_break_{side}_frac"] = frac
        bl = h.bone_len[h.present]
        mean = bl.mean(0)
        cv = bl.std(0) / np.where(mean == 0, 1, mean)
        metrics[f"bone_cv_max_{side}"] = float(cv.max())
        detail[f"worst_bone_{side}"] = geo.BONE_NAMES[int(cv.argmax())]
        any_mask |= m
        with np.errstate(invalid="ignore"):
            score = np.where(m, np.nanmax(np.where(h.bone_absdev > p["min_abs_dev_m"], h.bone_dev, 0), axis=1), 0)
        for a, b in geo.merge_runs(m, gap=5):
            t = a + int(np.argmax(score[a:b]))
            j = int(np.nanargmax(np.where(h.bone_absdev[t] > p["min_abs_dev_m"], h.bone_dev[t], -1)))
            events.append(Event(SPEC.id, a, b, f"{side} hand bone {geo.BONE_NAMES[j]} off its median by "
                                f"{100 * h.bone_dev[t, j]:.0f}% ({100 * h.bone_absdev[t, j]:.1f} cm)",
                                SPEC.severity, side=side, frame=t))
    frac_max = max(fracs) if fracs else 0.0
    metrics["bone_break_frac"] = frac_max
    events.sort(key=lambda e: -(e.end - e.start))
    return CheckResult(SPEC.id, frac_max > p["max_frame_share"], metrics=metrics, events=events[:20],
                       frame_mask=any_mask, detail=detail)
