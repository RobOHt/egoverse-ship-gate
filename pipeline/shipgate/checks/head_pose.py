"""placeholder_head_pose: obs_head_pose holds one constant pose on every frame."""
from __future__ import annotations

import numpy as np

from .. import geometry as geo
from ..io import Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec, Event

SPEC = CheckSpec(
    id="placeholder_head_pose",
    name="Placeholder head pose",
    kind="gate",
    severity="critical",
    question="Is the stored head pose one constant row instead of a measured trajectory?",
    rule=("The episode fails when every row of obs_head_pose within total_frames is identical (at least two "
          "frames). The research sample shows the same signature on every such episode, with x and y exactly 0, "
          "a height between 0.86 and 1.60 m and the camera tilted downward."),
    params={"min_frames": 2},
    why=("Training expresses every action relative to the head frame, so a constant pose turns a moving "
         "egocentric camera into a fixed one and teaches hand motion that is really head motion. The EgoVerse "
         "validator passes these episodes, and 17 of them are active in the database."),
    gaming=("A pipeline could add a tiny drift to a placeholder pose and pass the exact rule. Mecka's own "
            "frozen_cam_frames field has the same weakness. The audit closes the gap by comparing the pose with "
            "camera motion seen in the video, and a drift-aware variant would compare head rotation with image "
            "motion between frames one second apart."),
    disposition="mark",
    disposition_detail=("mark the episode as not an egocentric trajectory and hold it from egocentric-action "
                        "deliveries; its hand data can still serve camera-free uses"),
    implementation="pipeline/shipgate/checks/head_pose.py",
)


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    p = {**SPEC.params, **(params or {})}
    head = ep.head
    T = ep.T
    same = np.all(np.diff(head, axis=0) == 0, axis=1) if T > 1 else np.zeros(0, bool)
    longest_hold = geo.longest_run(same)
    constant = bool(T >= p["min_frames"] and longest_hold >= T - 1)
    metrics = {
        "head_constant": int(constant),
        "head_exact_repeat_frames": int(same.sum()),
        "head_longest_hold_frames": int(longest_hold),
    }
    events: list[Event] = []
    detail: dict = {}
    if constant:
        row = head[0]
        fwd = geo.camera_forward_world(row)
        tilt = float(np.degrees(np.arcsin(np.clip(-fwd[2], -1, 1))))  # world z is up (gravity aligned)
        xy_zero = bool(row[0] == 0 and row[1] == 0)
        metrics.update({"head_const_height_m": float(row[2]), "head_const_tilt_down_deg": tilt,
                        "head_const_xy_zero": int(xy_zero)})
        label = (f"head pose identical on all {T} frames (x and y {'exactly 0' if xy_zero else 'nonzero'}, height "
                 f"{row[2]:.2f} m, camera {tilt:.0f} degrees below horizontal)")
        events.append(Event(SPEC.id, 0, T, label, SPEC.severity, frame=T // 2))
        detail = {"row": row.tolist(), "tilt_down_deg": tilt, "xy_zero": xy_zero}
    return CheckResult(SPEC.id, constant, metrics=metrics, events=events,
                       frame_mask=np.full(T, constant), detail=detail)
