"""Per-frame signals derived once per episode and shared by the checks, the episode series and the
planted-defect benchmark.

Every per-frame array has length T and is aligned to frames: element t of a step array is the move
from frame t - 1 to frame t (element 0 is 0), so "the jump at frame 655" means the step into frame 655,
as in the research scripts (``video_checks.py`` renders ``argmax(step) + 1``).
"""
from __future__ import annotations

import warnings
from dataclasses import dataclass

import numpy as np

from . import geometry as geo
from .io import SIDES, Episode


@dataclass
class HandSignals:
    side: str
    present: np.ndarray            # (T,) the row carries data
    k3: np.ndarray                 # (T, 21, 3) world keypoints
    cam: np.ndarray | None         # (T, 21, 3) camera-frame keypoints
    u: np.ndarray | None           # (T, 21) pixel coordinates at 640x360
    v: np.ndarray | None
    z: np.ndarray | None           # (T, 21) depth along the optical axis, m
    n_in: np.ndarray | None        # (T,) joints inside the 640x360 image
    out_of_view: np.ndarray | None  # (T,) present and no joint inside the image
    wrist_step_world: np.ndarray   # (T,) m, NaN unless frames t - 1 and t are both present
    wrist_step_cam: np.ndarray     # (T,) m, same in the camera frame
    bone_len: np.ndarray           # (T, 20) m
    bone_med: np.ndarray           # (20,) episode median over present frames
    bone_dev: np.ndarray           # (T, 20) relative deviation from the median, NaN on absent frames
    bone_absdev: np.ndarray        # (T, 20) absolute deviation, m
    acc: np.ndarray                # (T - 2, 21) second difference of the world keypoints, m per frame^2
    acc_cam: np.ndarray            # (T - 2, 21) same in the camera frame
    trip: np.ndarray               # (T - 2,) frames t - 1, t, t + 1 all present


@dataclass
class Signals:
    T: int
    fps: int
    head_step: np.ndarray   # (T,) m
    head_ang: np.ndarray    # (T,) deg
    hands: dict[str, HandSignals | None]
    has_projection: bool

    def hand(self, side: str) -> HandSignals | None:
        return self.hands.get(side)


def _aligned(x: np.ndarray, T: int) -> np.ndarray:
    out = np.zeros(T)
    if T > 1:
        out[1:] = x
    return out


def hand_signals(ep: Episode, side: str) -> HandSignals | None:
    k3 = ep.kp.get(side)
    if k3 is None:
        return None
    T = ep.T
    pres = geo.present_mask(k3)
    cam = geo.to_camera(ep.head, k3) if T else np.zeros((0, 21, 3))
    if ep.K is not None:
        u, v, z = geo.project(cam, ep.K)
        inimg = geo.in_image(u, v, z)
        n_in = inimg.sum(axis=1)
        oov = pres & (n_in == 0)
    else:
        u = v = z = n_in = oov = None
    both = np.zeros(T, bool)
    if T > 1:
        both[1:] = pres[1:] & pres[:-1]
    ws = _aligned(np.linalg.norm(np.diff(k3[:, 0], axis=0), axis=1), T) if T > 1 else np.zeros(T)
    wc = _aligned(np.linalg.norm(np.diff(cam[:, 0], axis=0), axis=1), T) if T > 1 else np.zeros(T)
    ws = np.where(both, ws, np.nan)
    wc = np.where(both, wc, np.nan)
    bl = geo.bone_lengths(k3)
    med = np.median(bl[pres], axis=0) if pres.any() else np.zeros(len(geo.FINGER_EDGES))
    dev = np.abs(bl / np.where(med == 0, 1, med) - 1)
    absdev = np.abs(bl - med)
    dev[~pres] = np.nan
    absdev[~pres] = np.nan
    if T > 2:
        acc = np.linalg.norm(k3[2:] - 2 * k3[1:-1] + k3[:-2], axis=2)
        acc_c = np.linalg.norm(cam[2:] - 2 * cam[1:-1] + cam[:-2], axis=2)
        trip = pres[2:] & pres[1:-1] & pres[:-2]
    else:
        acc = acc_c = np.zeros((0, 21))
        trip = np.zeros(0, bool)
    return HandSignals(side=side, present=pres, k3=k3, cam=cam, u=u, v=v, z=z, n_in=n_in, out_of_view=oov,
                       wrist_step_world=ws, wrist_step_cam=wc, bone_len=bl, bone_med=med, bone_dev=dev,
                       bone_absdev=absdev, acc=acc, acc_cam=acc_c, trip=trip)


def compute(ep: Episode) -> Signals:
    step, ang = geo.head_steps(ep.head)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        hands = {s: hand_signals(ep, s) for s in SIDES}
    return Signals(T=ep.T, fps=ep.fps, head_step=_aligned(step, ep.T), head_ang=_aligned(ang, ep.T),
                   hands=hands, has_projection=ep.K is not None)


def bone_break_mask(h: HandSignals, rel: float = 0.25, abs_m: float = 0.01) -> np.ndarray:
    """(T,) frames where any bone is more than ``rel`` and more than ``abs_m`` off its episode median."""
    with np.errstate(invalid="ignore"):
        m = ((h.bone_dev > rel) & (h.bone_absdev > abs_m)).any(axis=1)
    return m & h.present


def bone_dev_floor(h: HandSignals, abs_m: float = 0.01) -> np.ndarray:
    """(T,) largest relative bone deviation among bones that are also more than ``abs_m`` off."""
    with np.errstate(invalid="ignore"):
        d = np.where(h.bone_absdev > abs_m, h.bone_dev, 0.0)
    d = np.nan_to_num(d, nan=0.0)
    return d.max(axis=1) if d.size else np.zeros(len(h.present))
