"""wrist_teleport: a wrist that moves more than 0.30 m in one frame (9 m/s at 30 fps)."""
from __future__ import annotations

import numpy as np

from .. import geometry as geo
from ..io import SIDES, Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec, Event

SPEC = CheckSpec(
    id="wrist_teleport",
    name="Wrist teleport",
    kind="gate",
    severity="critical",
    question="Does a wrist move further in one frame than a human hand can?",
    rule=("The episode fails when a wrist (keypoint 0) moves more than 0.30 m in the world frame between two "
          "consecutive frames on which that hand is tracked, which is 9 m/s at 30 fps."),
    params={"max_step_m": 0.30, "trim_margin_frames": 15},
    why=("A teleport becomes a one-frame action of tens of centimetres inside every action chunk that spans it. "
         "Mecka's qa block records the largest wrist step in max_wrist_step_m but its glitch count ignores it."),
    gaming=("Smoothing a teleport over a few frames keeps every single step under 0.30 m. The benchmark reports "
            "the floor of the same per-frame score calibrated on clean frames, which shows how far below the "
            "gate threshold a planted glitch can hide."),
    disposition="trim",
    disposition_detail="trim the teleport frames plus 15 frames (0.5 s) either side",
    implementation="pipeline/shipgate/checks/wrist_teleport.py",
)


def score(sig) -> np.ndarray:
    """Per-frame world wrist step, worst hand, NaN treated as 0."""
    cols = [np.nan_to_num(sig.hand(s).wrist_step_world, nan=0.0) for s in SIDES if sig.hand(s) is not None]
    return np.max(np.stack(cols), axis=0) if cols else np.zeros(sig.T)


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    p = {**SPEC.params, **(params or {})}
    T = ep.T
    mask = np.zeros(T, bool)
    metrics: dict = {}
    events = []
    maxes = []
    for side in SIDES:
        h = sig.hand(side)
        if h is None:
            metrics[f"wrist_step_max_{side}_m"] = None
            continue
        ws = h.wrist_step_world
        valid = ws[np.isfinite(ws)]
        mx = float(valid.max()) if len(valid) else None
        metrics[f"wrist_step_max_{side}_m"] = mx
        if mx is not None:
            maxes.append(mx)
        with np.errstate(invalid="ignore"):
            m = np.nan_to_num(ws, nan=0.0) > p["max_step_m"]
        mask |= m
        for a, b in geo.merge_runs(m, gap=2):
            t = a + int(np.nanargmax(ws[a:b]))
            events.append(Event(SPEC.id, a, b, f"{side} wrist moved {ws[t]:.2f} m in one frame", SPEC.severity,
                                side=side, frame=t))
    metrics["max_wrist_step_m"] = max(maxes) if maxes else None
    metrics["wrist_teleport_frames"] = int(mask.sum())
    return CheckResult(SPEC.id, bool(mask.any()), metrics=metrics, events=events[:20], frame_mask=mask)
