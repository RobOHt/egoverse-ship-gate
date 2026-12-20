"""Exact reproduction of Mecka's own per-episode ``qa`` block (stored on the mono subset only).

``zarr.attrs["qa"]`` holds six fields. All six reproduce to 1e-9 from the raw arrays on 144 of 144
downloaded mono episodes with the definitions below (research ``reproduce_mecka_qa.py``). The definition
of ``glitch_frames`` is undocumented; a grid of 1,006 per-frame rule variants (head step, head rotation,
wrist step, alone or combined) finds exactly one that matches every episode.
"""
from __future__ import annotations

import itertools

import numpy as np

from . import geometry as geo
from .io import Episode

GLITCH_STEP_M = 0.05
GLITCH_ROT_DEG = 10.0
EXACT_TOL = 1e-9

FIELDS = ("max_cam_step_m", "max_cam_rot_deg", "max_wrist_step_m", "zero_hand_frames", "frozen_cam_frames",
          "glitch_frames")
DEFINITIONS = {
    "max_cam_step_m": "largest frame-to-frame head translation, in metres",
    "max_cam_rot_deg": "largest frame-to-frame head rotation (geodesic angle), in degrees",
    "max_wrist_step_m": ("largest frame-to-frame move of keypoint 0 over both hands, in metres (equal to the "
                         "wrist pose position step)"),
    "zero_hand_frames": "frames where either hand's 63 keypoint values are all zero",
    "frozen_cam_frames": "frames whose head pose row exactly repeats the previous row",
    "glitch_frames": ("frames where the head moves more than 0.05 m or turns more than 10 degrees from the "
                      "previous frame; the hands are not consulted"),
}


def glitch_mask(head: np.ndarray) -> np.ndarray:
    """(T - 1,) Mecka's glitch rule on every frame-to-frame step."""
    step, ang = geo.head_steps(head)
    return (step > GLITCH_STEP_M) | (ang > GLITCH_ROT_DEG)


def compute(ep: Episode) -> dict:
    """The six qa fields from the arrays, exactly as Mecka computes them."""
    head = ep.head
    step, ang = geo.head_steps(head)
    T = ep.T
    kl, kr = ep.kp.get("left"), ep.kp.get("right")
    wsteps = []
    zero = np.zeros(T, bool)
    for k in (kl, kr):
        if k is None:
            continue
        if T > 1:
            wsteps.append(np.linalg.norm(np.diff(k[:, 0], axis=0), axis=1))
        zero |= np.all(k.reshape(T, -1) == 0, axis=1)
    wstep = np.maximum.reduce(wsteps) if wsteps else np.zeros(0)
    frozen = np.all(np.diff(head, axis=0) == 0, axis=1) if T > 1 else np.zeros(0, bool)
    return {
        "max_cam_step_m": float(step.max()) if len(step) else 0.0,
        "max_cam_rot_deg": float(ang.max()) if len(ang) else 0.0,
        "max_wrist_step_m": float(wstep.max()) if len(wstep) else 0.0,
        "zero_hand_frames": int(zero.sum()),
        "frozen_cam_frames": int(frozen.sum()),
        "glitch_frames": int(((step > GLITCH_STEP_M) | (ang > GLITCH_ROT_DEG)).sum()),
    }


def matches(computed: float, stored: float) -> bool:
    return abs(computed - stored) <= EXACT_TOL * max(1.0, abs(stored))


def reproduce(episodes: list[tuple[dict, dict]]) -> list[dict]:
    """episodes: (stored qa, computed qa) pairs. Returns per-field match counts and max abs diff."""
    out = []
    for f in FIELDS:
        pairs = [(c[f], s[f]) for s, c in episodes if f in s]
        out.append({
            "field": f,
            "definition": DEFINITIONS[f],
            "matched": int(sum(matches(a, b) for a, b in pairs)),
            "of": len(pairs),
            "maxAbsDiff": float(max((abs(a - b) for a, b in pairs), default=0.0)),
        })
    return out


GRID_STEP = [0.02, 0.03, 0.05, 0.08, 0.1, 0.15, 0.2, 0.3, None]
GRID_ROT = [3, 5, 8, 10, 15, 20, 30, None]
GRID_WRIST = [0.05, 0.08, 0.1, 0.15, 0.2, 0.3, None]


def glitch_rule_search(series: list[dict]) -> list[dict]:
    """Score every rule variant by how many episodes it reproduces exactly. ``series`` items hold
    ``step``, ``ang`` and ``wstep`` arrays (T - 1) and the stored ``target`` glitch count."""
    target = np.array([s["target"] for s in series])
    res = []
    for st, an, w in itertools.product(GRID_STEP, GRID_ROT, GRID_WRIST):
        if st is None and an is None and w is None:
            continue
        for op in ("or", "and"):
            cnt = []
            for s in series:
                masks = []
                if st is not None:
                    masks.append(s["step"] > st)
                if an is not None:
                    masks.append(s["ang"] > an)
                if w is not None:
                    masks.append(s["wstep"] > w)
                m = np.logical_or.reduce(masks) if op == "or" else np.logical_and.reduce(masks)
                cnt.append(int(m.sum()))
            cnt = np.array(cnt)
            res.append({"exact": int((cnt == target).sum()), "meanAbsErr": float(np.abs(cnt - target).mean()),
                        "headStepGtM": st, "headRotGtDeg": an, "wristStepGtM": w, "combine": op})
    res.sort(key=lambda r: (-r["exact"], r["meanAbsErr"]))
    return res


def search_inputs(ep: Episode) -> dict:
    step, ang = geo.head_steps(ep.head)
    T = ep.T
    ws = [np.linalg.norm(np.diff(ep.kp[s][:, 0], axis=0), axis=1) for s in ("left", "right") if ep.kp.get(s) is not None]
    wstep = np.maximum.reduce(ws) if ws and T > 1 else np.zeros(max(T - 1, 0))
    return {"step": step, "ang": ang, "wstep": wstep, "target": int(ep.qa["glitch_frames"]) if ep.qa else 0}
