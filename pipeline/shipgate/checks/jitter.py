"""jitter: keypoint noise, as the median second difference, tracked per pipeline generation."""
from __future__ import annotations

import numpy as np

from ..io import SIDES, Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec

SPEC = CheckSpec(
    id="jitter",
    name="Keypoint jitter",
    kind="monitor",
    severity="info",
    question="How noisy are the hand keypoints, and is that noise drifting between pipeline versions?",
    rule=("Jitter is the median, over tracked frames and all 21 joints, of the second difference of the world "
          "keypoints in mm per frame squared (1 mm per frame squared is 0.9 m/s squared at 30 fps). It is "
          "reported per episode and summarised per generation. It raises no episode candidates, because jitter "
          "has no ground truth here."),
    params={"unit": "mm per frame^2", "accel_outlier_factor": 10.0, "accel_outlier_floor_mps2": 100.0},
    why=("Mono hands are about twice as noisy as current hands, so a threshold tuned on one pipeline misfires on "
         "the other. Comparing pipelines and tracking drift is what jitter is good for."),
    gaming=("Heavy smoothing lowers jitter while blurring real fast motion, so a falling jitter number is not "
            "evidence of better tracking. Pair it with the planted-noise floor in the benchmark."),
    disposition="none",
    disposition_detail="none; jitter alone never removes data",
    implementation="pipeline/shipgate/checks/jitter.py",
)


def episode_jitter_mm(sig: Signals) -> float | None:
    vals = []
    for s in SIDES:
        h = sig.hand(s)
        if h is None or not h.trip.any():
            continue
        vals.append(float(np.median(h.acc[h.trip]) * 1000))
    return max(vals) if vals else None


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    p = {**SPEC.params, **(params or {})}
    metrics: dict = {}
    outliers = 0
    for s in SIDES:
        h = sig.hand(s)
        if h is None or not h.trip.any():
            metrics[f"jitter_{s}_mm"] = None
            continue
        a = h.acc[h.trip]
        metrics[f"jitter_{s}_mm"] = float(np.median(a) * 1000)
        metrics[f"jitter_cam_{s}_mm"] = float(np.median(h.acc_cam[h.trip]) * 1000)
        frame_acc = a.max(axis=1) * ep.fps * ep.fps
        metrics[f"accel_p99_{s}_mps2"] = float(np.percentile(frame_acc, 99))
        med = np.median(frame_acc)
        outliers += int((frame_acc > max(p["accel_outlier_factor"] * med, p["accel_outlier_floor_mps2"])).sum())
    vals = [metrics.get(f"jitter_{s}_mm") for s in SIDES if metrics.get(f"jitter_{s}_mm") is not None]
    metrics["jitter_mm"] = max(vals) if vals else None
    metrics["accel_outlier_frames"] = outliers
    return CheckResult(SPEC.id, False, metrics=metrics)
