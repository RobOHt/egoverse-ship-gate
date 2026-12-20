"""zero_rows: all-zero rows inside [:total_frames] (the converter's encoding of a lost hand)."""
from __future__ import annotations

import numpy as np

from .. import geometry as geo
from ..io import NUMERIC_KEYS, SIDES, Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec, Event

SPEC = CheckSpec(
    id="zero_rows",
    name="Zero rows within total_frames",
    kind="verifier",
    severity="critical",
    question="Does any numeric array hold an all-zero row inside the episode's own frames?",
    rule=("Count rows that are all zeros in obs_head_pose and in each hand's keypoint, wrist and end-effector "
          "arrays, within [:total_frames] only. The episode fails on any such row. Rows past total_frames are "
          "padding that the spec allows and are not counted."),
    params={"slice_to_total_frames": True},
    why=("The converter writes a lost hand as zeros, whose zero quaternion then fails the validator, so a zero "
         "row is a hole in the data. The repo's own scanner reads whole arrays, so on the mono subset it would "
         "report thousands of padding rows as corruption, none of them real."),
    gaming=("A pipeline that fills every lost frame passes, which is exactly what the current and mono "
            "generations do. That is why the visibility check exists, and why the benchmark plants holds and "
            "straight-line fills as well as zeros."),
    disposition="drop",
    disposition_detail="drop the episode, or re-export it with the hand marked invalid as the raw delivery spec asks",
    implementation="pipeline/shipgate/checks/zero_rows.py",
)


def zero_row_mask(x: np.ndarray | None) -> np.ndarray | None:
    if x is None:
        return None
    return np.all(x.reshape(len(x), -1) == 0, axis=1)


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    T = ep.T
    arrays = {"obs_head_pose": ep.head}
    for s in SIDES:
        arrays[f"{s}.obs_keypoints"] = ep.kp.get(s)
        arrays[f"{s}.obs_wrist_pose"] = ep.wrist.get(s)
        arrays[f"{s}.obs_ee_pose"] = ep.ee.get(s)
    total = 0
    any_mask = np.zeros(T, bool)
    metrics: dict = {}
    for k in NUMERIC_KEYS:
        m = zero_row_mask(arrays.get(k))
        if m is None:
            continue
        total += int(m.sum())
        any_mask |= m
    metrics["zero_rows_in_frames"] = total
    metrics["zero_rows_padding"] = int(sum(ep.pad_zero_rows.values()))
    metrics["scanner_false_alarm_rows_left_kp"] = int(ep.pad_zero_rows.get("left.obs_keypoints", 0))
    events = []
    for s in SIDES:
        m = zero_row_mask(ep.kp.get(s))
        if m is None:
            continue
        metrics[f"zero_rows_{s}_kp"] = int(m.sum())
        for a, b in geo.merge_runs(m, gap=0):
            events.append(Event(SPEC.id, a, b, f"{s} hand stored as zeros for {(b - a) / ep.fps:.1f} s", SPEC.severity,
                                side=s, frame=(a + b) // 2))
    events.sort(key=lambda e: -(e.end - e.start))
    return CheckResult(SPEC.id, total > 0, metrics=metrics, events=events[:20], frame_mask=any_mask)
