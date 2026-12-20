"""slam_jump: a head pose jump in the world frame that the camera-frame hands do not share."""
from __future__ import annotations

import numpy as np

from ..io import SIDES, Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec, Event

SPEC = CheckSpec(
    id="slam_jump",
    name="SLAM jump confirmed in the camera frame",
    kind="gate",
    severity="critical",
    question="Does the head pose jump in one frame while the hands stay put relative to the camera?",
    rule=("A frame is a SLAM jump when the head moves more than 0.30 m or turns more than 30 degrees from the "
          "previous frame, and every tracked wrist moves less than 3 cm relative to the camera over the same "
          "frame. The episode fails on any such frame. The hands in these episodes are carried into the world "
          "frame by the head pose, so a relocalisation moves head and hands together in the world while the "
          "camera-frame hands barely move."),
    params={"max_head_step_m": 0.30, "max_head_rot_deg": 30.0, "max_cam_wrist_step_m": 0.03},
    why=("Every 100 frame action chunk that spans the jump teaches a motion of up to a metre that never "
         "happened. Mecka's glitch rule counts head steps above 5 cm or 10 degrees, but it cannot tell a "
         "relocalisation from a fast head turn and it never looks at the hands."),
    gaming=("A pipeline could smooth the head track over a few frames so no single step crosses 0.30 m. The "
            "planted-defect benchmark measures the detector's floor with the score calibrated on clean frames "
            "instead of the fixed gate threshold, and the camera-frame confirmation is hard to fake because it "
            "ties two streams together."),
    disposition="trim",
    disposition_detail=("split the episode at the jump frame so no action chunk spans it; nothing else is "
                        "removed"),
    implementation="pipeline/shipgate/checks/slam_jump.py",
)


def cam_wrist_steps(sig: Signals) -> np.ndarray:
    """(T, 2) camera-frame wrist step per hand, NaN where the hand is not tracked on both frames."""
    cols = []
    for s in SIDES:
        h = sig.hand(s)
        cols.append(h.wrist_step_cam if h is not None else np.full(sig.T, np.nan))
    return np.stack(cols, 1)


def confirmed_mask(sig: Signals, p: dict) -> tuple[np.ndarray, np.ndarray]:
    """(confirmed, unconfirmed) frame masks."""
    big = (sig.head_step > p["max_head_step_m"]) | (sig.head_ang > p["max_head_rot_deg"])
    cw = cam_wrist_steps(sig)
    evaluable = np.isfinite(cw).any(axis=1)
    with np.errstate(invalid="ignore"):
        still = np.nanmax(np.where(np.isfinite(cw), cw, -np.inf), axis=1) < p["max_cam_wrist_step_m"]
    conf = big & evaluable & still
    return conf, big & ~conf


def score(sig: Signals, p: dict | None = None) -> np.ndarray:
    """Per-frame benchmark score: the head step in metres where the camera-frame confirmation holds,
    0 elsewhere. The gate compares it with 0.30 m; the benchmark calibrates it on clean frames."""
    p = {**SPEC.params, **(p or {})}
    cw = cam_wrist_steps(sig)
    evaluable = np.isfinite(cw).any(axis=1)
    with np.errstate(invalid="ignore"):
        still = np.nanmax(np.where(np.isfinite(cw), cw, -np.inf), axis=1) < p["max_cam_wrist_step_m"]
    return np.where(evaluable & still, sig.head_step, 0.0)


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    p = {**SPEC.params, **(params or {})}
    conf, unconf = confirmed_mask(sig, p)
    T = ep.T
    metrics = {
        "head_max_step_m": float(sig.head_step.max()) if T > 1 else 0.0,
        "head_max_rot_deg": float(sig.head_ang.max()) if T > 1 else 0.0,
        "slam_jump_frames": int(conf.sum()),
        "head_jump_unconfirmed_frames": int(unconf.sum()),
    }
    events: list[Event] = []
    cw = cam_wrist_steps(sig)
    detail = {"confirmed": [], "unconfirmed": []}
    for t in np.flatnonzero(conf).tolist():
        ws = [sig.hand(s).wrist_step_world[t] for s in SIDES if sig.hand(s) is not None]
        ws = [w for w in ws if np.isfinite(w)]
        c = cw[t][np.isfinite(cw[t])]
        lab = (f"head moved {sig.head_step[t]:.2f} m and turned {sig.head_ang[t]:.1f} degrees in one frame, while "
               f"the wrists moved {1000 * c.min():.0f} to {1000 * c.max():.0f} mm relative to the camera")
        events.append(Event(SPEC.id, t, t + 1, lab, SPEC.severity, frame=t))
        detail["confirmed"].append({"frame": t, "head_step_m": float(sig.head_step[t]), "head_rot_deg": float(sig.head_ang[t]),
                                    "world_wrist_step_m": [float(w) for w in ws], "cam_wrist_step_m": [float(x) for x in c]})
    for t in np.flatnonzero(unconf).tolist()[:50]:
        c = cw[t][np.isfinite(cw[t])]
        detail["unconfirmed"].append({"frame": t, "head_step_m": float(sig.head_step[t]), "head_rot_deg": float(sig.head_ang[t]),
                                      "cam_wrist_step_m": [float(x) for x in c]})
    if conf.any():
        metrics["slam_jump_max_m"] = float(sig.head_step[conf].max())
    return CheckResult(SPEC.id, bool(conf.any()), metrics=metrics, events=events[:20], frame_mask=conf, detail=detail)
