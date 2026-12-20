"""derived_streams: redundant streams must agree with the keypoints they were computed from."""
from __future__ import annotations

import numpy as np

from .. import geometry as geo
from ..io import SIDES, Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec, Event

SPEC = CheckSpec(
    id="derived_streams",
    name="Derived stream verifiers",
    kind="verifier",
    severity="critical",
    question="Do the wrist and end-effector streams agree with the keypoints they were derived from?",
    rule=("On every tracked frame the wrist pose position must equal keypoint 0 and the end-effector position "
          "must equal the centroid of joints 0, 5, 9, 13 and 17 (99th percentile error at most 1 mm), the "
          "end-effector rotation must equal the wrist rotation (at most 1 degree), and the wrist rotations must "
          "match the rotation rebuilt from the keypoints (median at most 10 degrees) under one left-wrist "
          "convention. A dataset must use one left-wrist convention throughout."),
    params={"max_pos_err_mm": 1.0, "max_ee_wrist_rot_deg": 1.0, "max_rot_median_deg": 10.0},
    why=("These checks are free and exact because they tie redundant streams together, so content cannot game "
         "them. They catch pipeline regressions such as the left-wrist convention split, where every current "
         "episode uses the old double-mirrored left hand and every mono episode the corrected one, while the "
         "repo's runtime probe samples only three episodes per dataset."),
    gaming=("They prove internal consistency only. A pipeline that derives every stream from the same wrong "
            "keypoints passes, which is why the visibility and skeleton checks look at the keypoints themselves."),
    disposition="drop",
    disposition_detail="drop the episode and report a pipeline regression",
    implementation="pipeline/shipgate/checks/derived_streams.py",
)


def _quat_angle_deg(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    na = np.linalg.norm(a, axis=1)
    nb = np.linalg.norm(b, axis=1)
    d = np.abs(np.sum(a * b, axis=1)) / np.where(na * nb == 0, 1, na * nb)
    return np.degrees(2 * np.arccos(np.clip(d, 0, 1)))


def convention(right_post: float | None, left_pre: float | None, left_post: float | None, tol: float) -> str:
    """The research's verdict (episode_metrics.py), as egomimic's left_wrist_convention() but on every
    frame: requires the right hand to match the post-fix relabel first."""
    if right_post is None or not np.isfinite(right_post) or not right_post <= tol:
        return "unknown"
    if left_pre is not None and np.isfinite(left_pre) and left_pre <= tol:
        return "pre_fix"
    if left_post is not None and np.isfinite(left_post) and left_post <= tol:
        return "post_fix"
    return "unknown"


def frame_score(ep: Episode, sig: Signals, conv: str) -> np.ndarray:
    """Per-frame benchmark score: worst rotation mismatch (deg) between stored wrist rotations and the
    keypoint rotation under this episode's convention (post fix for the right hand)."""
    out = np.zeros(ep.T)
    for side in SIDES:
        h = sig.hand(side)
        w = ep.wrist.get(side)
        if h is None or w is None:
            continue
        rel = geo.ROT_PRE_FIX_LEFT if (side == "left" and conv == "pre_fix") else geo.ROT_POST_FIX
        mis = geo.rotation_mismatch_deg(h.k3, w, rel)
        out = np.maximum(out, np.nan_to_num(np.where(h.present, mis, 0), nan=0.0))
    return out


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    p = {**SPEC.params, **(params or {})}
    metrics: dict = {}
    problems: list[str] = []
    rot: dict = {}
    for side in SIDES:
        h = sig.hand(side)
        w, e = ep.wrist.get(side), ep.ee.get(side)
        if h is None or not h.present.any():
            continue
        pres = h.present
        k3 = h.k3
        if w is not None:
            err = np.linalg.norm(w[pres, :3] - k3[pres, 0], axis=1) * 1000
            metrics[f"wrist_vs_kp0_{side}_mm"] = float(np.percentile(err, 99))
            if metrics[f"wrist_vs_kp0_{side}_mm"] > p["max_pos_err_mm"]:
                problems.append(f"{side} wrist pose is {metrics[f'wrist_vs_kp0_{side}_mm']:.1f} mm from keypoint 0")
            rot[(side, "post")] = geo.rotation_consistency(k3[pres], w[pres], geo.ROT_POST_FIX)
            if side == "left":
                rot[(side, "pre")] = geo.rotation_consistency(k3[pres], w[pres], geo.ROT_PRE_FIX_LEFT)
        if e is not None:
            c5 = k3[:, geo.EE_JOINTS].mean(1)
            c4 = k3[:, [0, 5, 9, 13]].mean(1)
            metrics[f"ee_vs_centroid5_{side}_mm"] = float(np.percentile(np.linalg.norm(e[pres, :3] - c5[pres], axis=1), 99) * 1000)
            metrics[f"ee_vs_centroid4_{side}_mm"] = float(np.percentile(np.linalg.norm(e[pres, :3] - c4[pres], axis=1), 99) * 1000)
            if metrics[f"ee_vs_centroid5_{side}_mm"] > p["max_pos_err_mm"]:
                problems.append(f"{side} end-effector is {metrics[f'ee_vs_centroid5_{side}_mm']:.1f} mm from the 5 joint centroid")
            if w is not None:
                ang = _quat_angle_deg(e[pres, 3:7], w[pres, 3:7])
                metrics[f"ee_vs_wrist_rot_{side}_deg"] = float(ang.max()) if len(ang) else 0.0
                if metrics[f"ee_vs_wrist_rot_{side}_deg"] > p["max_ee_wrist_rot_deg"]:
                    problems.append(f"{side} end-effector rotation differs from the wrist rotation")
    rp = rot.get(("right", "post"))
    lp, lq = rot.get(("left", "pre")), rot.get(("left", "post"))
    metrics["right_rot_vs_kp_deg"] = rp
    metrics["left_rot_vs_kp_prefix_deg"] = lp
    metrics["left_rot_vs_kp_postfix_deg"] = lq
    conv = convention(rp, lp, lq, p["max_rot_median_deg"])
    left_tracked = sig.hand("left") is not None and sig.hand("left").present.any()
    right_tracked = sig.hand("right") is not None and sig.hand("right").present.any()
    if right_tracked and (rp is None or not np.isfinite(rp) or rp > p["max_rot_median_deg"]):
        problems.append("right wrist rotation does not match its keypoints")
    if left_tracked and right_tracked and conv == "unknown":
        problems.append("left wrist rotation matches neither convention")
    events = [Event(SPEC.id, 0, ep.T, pr, SPEC.severity, frame=ep.T // 2) for pr in problems]
    return CheckResult(SPEC.id, bool(problems), metrics=metrics, events=events,
                       detail={"left_wrist_convention": conv if left_tracked else "no_left_hand", "problems": problems})
