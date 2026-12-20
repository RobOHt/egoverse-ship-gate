"""idle: spans where both hands and fingers stay still, a review queue for lost time."""
from __future__ import annotations

import numpy as np

from .. import geometry as geo
from ..io import Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec, Event

SPEC = CheckSpec(
    id="idle",
    name="Idle candidates",
    kind="monitor",
    severity="minor",
    question="Does the episode spend a large share of its time with both hands and fingers still?",
    rule=("A frame is strictly idle when both wrists move less than 3 cm/s net over a centred 1 s window and no "
          "fingertip moves more than 2 cm/s relative to its wrist over the same window. Spans of at least 2 s "
          "count. The episode becomes a review candidate when strict idle spans cover more than 20% of its "
          "frames."),
    params={"wrist_net_speed_mps": 0.03, "finger_net_speed_mps": 0.02, "min_span_s": 2.0, "max_share": 0.20},
    why=("Idle spans are recorded hours that teach nothing, and on current episodes they reach about 4% of frames. "
         "Net displacement is used instead of frame-to-frame speed because jitter alone keeps mono hands above any "
         "speed threshold."),
    gaming=("Fine manipulation with still wrists looks idle, and the research audit found 0 real stalls in the 2 "
            "longest flagged spans, so this is a candidate list of unknown and probably low precision."),
    disposition="review",
    disposition_detail="queue the idle spans for review; nothing is removed automatically",
    implementation="pipeline/shipgate/checks/idle.py",
)


def idle_masks(ep: Episode, sig: Signals, p: dict) -> dict:
    T, fps = ep.T, ep.fps
    hl, hr = sig.hand("left"), sig.hand("right")
    if hl is None or hr is None:
        return {}
    fastest = np.fmax(geo.net_speed(hl.k3[:, 0], hl.present, fps), geo.net_speed(hr.k3[:, 0], hr.present, fps))
    fastest = np.nan_to_num(fastest, nan=np.inf)  # no data is not idle
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        art = np.fmax(geo.articulation_speed(hl.k3, hl.present, fps), geo.articulation_speed(hr.k3, hr.present, fps))
    strict = (fastest < p["wrist_net_speed_mps"]) & (np.nan_to_num(art, nan=np.inf) < p["finger_net_speed_mps"])
    min_len = int(p["min_span_s"] * fps)
    keep = np.zeros(T, bool)
    for s, n in geo.runs(strict):
        if n >= min_len:
            keep[s:s + n] = True
    out = {"strict": keep, "fastest": fastest}
    for th in (0.02, 0.03, 0.05):
        m = np.zeros(T, bool)
        for s, n in geo.runs(fastest < th):
            if n >= min_len:
                m[s:s + n] = True
        out[f"wrist_{int(th * 100)}"] = m
    ol = hl.out_of_view if hl.out_of_view is not None else np.zeros(T, bool)
    orr = hr.out_of_view if hr.out_of_view is not None else np.zeros(T, bool)
    unseen = (~hl.present | ol) & (~hr.present | orr)
    um = np.zeros(T, bool)
    for s, n in geo.runs(unseen):
        if n >= fps:
            um[s:s + n] = True
    out["unseen"] = um
    return out


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    p = {**SPEC.params, **(params or {})}
    m = idle_masks(ep, sig, p)
    if not m:
        return CheckResult(SPEC.id, False, applicable=False, metrics={"idle_strict_frac": None})
    T = ep.T
    strict = m["strict"]
    rs = geo.runs(strict)
    metrics = {
        "idle_strict_frac": float(strict.mean()) if T else 0.0,
        "idle_strict_longest_s": round(max((n for _, n in rs), default=0) / ep.fps, 3),
        "idle_frac_3cmps": float(m["wrist_3"].mean()) if T else 0.0,
        "both_hands_unseen_frac": float(m["unseen"].mean()) if T else 0.0,
        "lost_time_frac": float((strict | m["unseen"]).mean()) if T else 0.0,
    }
    events = [Event(SPEC.id, s, s + n, f"both hands still for {n / ep.fps:.1f} s", SPEC.severity, frame=s + n // 2)
              for s, n in sorted(rs, key=lambda r: -r[1])[:12]]
    flagged = metrics["idle_strict_frac"] > p["max_share"]
    return CheckResult(SPEC.id, flagged, metrics=metrics, events=events, frame_mask=strict)
