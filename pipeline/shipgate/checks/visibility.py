"""hand_out_of_view: a hand with full keypoints that projects entirely outside the camera image."""
from __future__ import annotations

import numpy as np

from .. import geometry as geo
from ..io import SIDES, Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec, Event

SPEC = CheckSpec(
    id="hand_out_of_view",
    name="Hand outside the camera image",
    kind="gate",
    severity="critical",
    question="Does a hand with full keypoints project entirely outside the camera image?",
    rule=("Project the 21 joints of each hand through obs_head_pose and the episode's own intrinsics into the "
          "640x360 image. A frame is out of view for a hand when the hand has data and none of its joints lands "
          "inside the image at a depth above 1 cm. The episode fails when either hand is out of view on more "
          "than 1% of its frames."),
    params={"max_frame_share": 0.01, "image_width_px": geo.IMG_W, "image_height_px": geo.IMG_H,
            "min_depth_m": geo.MIN_DEPTH_M, "trim_margin_frames": 15, "drop_above_share": 0.20},
    why=("Hand coverage reads 100% on every current and mono episode because the pipeline fills a lost hand "
         "instead of leaving it empty. A filled hand outside the view is an action label the camera never saw, "
         "and a hand covering the lens at the end of a clip produces an estimate with no meaning."),
    gaming=("A pipeline passes this check by placing filled hands inside the image, since projection cannot see "
            "a fill that lands in view. The blinded audit therefore also reviews unflagged control frames, which "
            "estimates how many filled hands hide inside the image."),
    disposition="trim",
    disposition_detail=("trim the out-of-view frames plus 15 frames (0.5 s) either side, and drop the episode "
                        "when the trim would remove more than 20% of it"),
    implementation="pipeline/shipgate/checks/visibility.py",
)


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    p = {**SPEC.params, **(params or {})}
    if not sig.has_projection:
        return CheckResult(SPEC.id, False, applicable=False, metrics={"oov_max_frac": None})
    T = ep.T
    any_mask = np.zeros(T, bool)
    metrics: dict = {}
    events: list[Event] = []
    detail: dict = {"sides": {}}
    worst = (0.0, None)
    longest = 0
    for side in SIDES:
        h = sig.hand(side)
        if h is None or h.out_of_view is None:
            metrics[f"oov_{side}_frac"] = None
            continue
        m = h.out_of_view
        frac = float(m.mean()) if T else 0.0
        metrics[f"oov_{side}_frac"] = frac
        any_mask |= m
        rs = sorted(geo.runs(m), key=lambda r: -r[1])
        longest = max(longest, rs[0][1] if rs else 0)
        detail["sides"][side] = {"frac": frac, "runs": rs[:10]}
        if frac > worst[0]:
            worst = (frac, side)
        for a, b in geo.merge_runs(m, gap=5):
            seg = m[a:b]
            events.append(Event(SPEC.id, a, b, f"{side} hand outside the image for {(b - a) / ep.fps:.1f} s "
                                f"({int(seg.sum())} frames)", SPEC.severity, side=side, frame=(a + b) // 2))
    fr = [v for k, v in metrics.items() if k.endswith("_frac") and v is not None]
    oov_max = max(fr) if fr else 0.0
    metrics["oov_max_frac"] = oov_max
    metrics["oov_longest_s"] = round(longest / ep.fps, 3)
    metrics["oov_any"] = int(oov_max > 0)
    detail["worst_side"] = worst[1]
    events.sort(key=lambda e: -(e.end - e.start))
    return CheckResult(SPEC.id, oov_max > p["max_frame_share"], metrics=metrics, events=events[:20],
                       frame_mask=any_mask, detail=detail)
