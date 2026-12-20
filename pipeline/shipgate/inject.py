"""Plant synthetic defects with known labels into real episodes (research ``fault_injection.py``).

Unlike the research script, every random choice (hand, start frame, direction, finger, noise seed) is drawn
once into a frozen manifest, and ``apply`` only reads those parameters, so a planted copy can be rebuilt
exactly from the manifest and the raw episode.
"""
from __future__ import annotations

import copy

import numpy as np

from .io import Episode

DEFECTS = {
    "zero_gap": {"label": "Gap written as zeros", "sizes": [3, 10, 30, 90], "unit": "frames",
                 "description": "k frames of one hand written as all zeros, the converter's encoding of a lost hand"},
    "hold_gap": {"label": "Gap filled by holding the last frame", "sizes": [3, 10, 30, 90], "unit": "frames",
                 "description": "k frames of one hand that repeat the last good frame"},
    "linear_gap": {"label": "Gap filled by a straight line", "sizes": [3, 10, 30, 90], "unit": "frames",
                   "description": "k frames of one hand replaced by linear interpolation between the gap ends"},
    "jitter": {"label": "Joint noise", "sizes": [0.5, 1, 2, 4], "unit": "mm",
               "description": "Gaussian noise with standard deviation sigma on every joint of one hand, whole episode"},
    "spike": {"label": "Single-frame hand glitch", "sizes": [0.5, 1, 2, 5, 10], "unit": "cm",
              "description": "one frame of one hand displaced as a whole by d in a random direction"},
    "head_jump": {"label": "Head (SLAM) jump", "sizes": [1, 2, 5, 10], "unit": "cm",
                  "description": ("head pose and both hands shifted by d in the world frame from one frame on, as a "
                                  "SLAM relocalisation would do")},
    "swap": {"label": "Left and right swapped", "sizes": [60], "unit": "frames",
             "description": "left and right hand keypoints and wrist poses exchanged for 60 frames (2 s)"},
    "bone": {"label": "Finger stretch", "sizes": [1.1, 1.2, 1.3, 1.5], "unit": "scale",
             "description": "one finger's PIP, DIP and tip pushed away from its MCP joint by a factor f for 30 frames"},
}
SCALE_TO_SI = {"frames": 1.0, "mm": 1e-3, "cm": 1e-2, "scale": 1.0}
EDGE = 30  # planted windows stay 30 frames away from either end, as in the research


def draw_plant(rng: np.random.Generator, T: int, defect: str, size: float) -> dict:
    """Random parameters of one planted copy, drawn in a fixed order."""
    side = "left" if rng.random() < 0.5 else "right"
    p: dict = {"defect": defect, "size": size, "side": side}
    if defect in ("zero_gap", "hold_gap", "linear_gap"):
        k = int(size)
        p.update(start=int(rng.integers(EDGE, T - k - EDGE)), length=k)
    elif defect == "spike" or defect == "head_jump":
        v = rng.normal(size=3)
        p.update(start=int(rng.integers(EDGE, T - 1 - EDGE)), length=1, direction=(v / np.linalg.norm(v)).tolist())
    elif defect == "jitter":
        p.update(start=0, length=T, noiseSeed=int(rng.integers(0, 2**31 - 1)))
    elif defect == "bone":
        p.update(start=int(rng.integers(EDGE, T - 30 - EDGE)), length=30, finger=int(rng.integers(0, 5)))
    elif defect == "swap":
        p.update(start=int(rng.integers(EDGE, T - 60 - EDGE)), length=60)
    else:
        raise ValueError(defect)
    return p


def _copy(ep: Episode) -> Episode:
    e = copy.copy(ep)
    e.head = ep.head.copy()
    e.kp = {s: (v.copy() if v is not None else None) for s, v in ep.kp.items()}
    e.wrist = {s: (v.copy() if v is not None else None) for s, v in ep.wrist.items()}
    e.ee = {s: (v.copy() if v is not None else None) for s, v in ep.ee.items()}
    return e


def apply(ep: Episode, plant: dict) -> tuple[Episode, np.ndarray]:
    """A planted copy of ``ep`` and the boolean mask of the frames that carry the defect."""
    e = _copy(ep)
    T = e.T
    d, side = plant["defect"], plant["side"]
    s, n = int(plant["start"]), int(plant["length"])
    t = s + n
    lab = np.zeros(T, bool)
    unit = DEFECTS[d]["unit"]
    mag = float(plant["size"]) * SCALE_TO_SI[unit]
    if d == "zero_gap":
        e.kp[side][s:t] = 0
        if e.wrist[side] is not None:
            e.wrist[side][s:t] = 0
        if e.ee[side] is not None:
            e.ee[side][s:t] = 0
        lab[s:t] = True
    elif d == "linear_gap":
        a, b = e.kp[side][s - 1], e.kp[side][t]
        w = (np.arange(1, n + 1) / (n + 1))[:, None, None]
        e.kp[side][s:t] = a + (b - a) * w
        lab[s:t] = True
    elif d == "hold_gap":
        e.kp[side][s:t] = e.kp[side][s - 1]
        lab[s:t] = True
    elif d == "spike":
        e.kp[side][s] += np.asarray(plant["direction"]) * mag
        lab[s] = True
    elif d == "jitter":
        g = np.random.default_rng(int(plant["noiseSeed"]))
        e.kp[side] = e.kp[side] + g.normal(scale=mag, size=e.kp[side].shape)
        lab[:] = True
    elif d == "bone":
        j0 = 1 + 4 * int(plant["finger"])
        for j in range(j0 + 1, j0 + 4):
            e.kp[side][s:t, j] = e.kp[side][s:t, j0] + (e.kp[side][s:t, j] - e.kp[side][s:t, j0]) * float(plant["size"])
        lab[s:t] = True
    elif d == "swap":
        for arrs in (e.kp, e.wrist):
            if arrs["left"] is None or arrs["right"] is None:
                continue
            a, b = arrs["left"][s:t].copy(), arrs["right"][s:t].copy()
            arrs["left"][s:t], arrs["right"][s:t] = b, a
        lab[s:t] = True
    elif d == "head_jump":
        off = np.asarray(plant["direction"]) * mag
        e.head[s:, :3] += off  # the world frame moves for everything after s
        for sd in ("left", "right"):
            if e.kp[sd] is not None:
                e.kp[sd][s:] += off
            if e.wrist[sd] is not None:
                e.wrist[sd][s:, :3] += off
            if e.ee[sd] is not None:
                e.ee[sd][s:, :3] += off
        lab[s] = True
    else:
        raise ValueError(d)
    return e, lab
