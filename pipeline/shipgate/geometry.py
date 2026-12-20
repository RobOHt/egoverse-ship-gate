"""Projection, camera frames and small array helpers.

Conventions, verified on Mecka's episodes (research findings section 1.3, `convention_check.py`):

* every pose is (T, 7): xyz in metres, then a wxyz quaternion, in a per-episode SLAM world frame
* ``obs_head_pose`` is T_world_camera in the optical convention (+x right, +y down, +z forward), so a
  world point maps into the camera frame as ``p_cam = R^T (p_world - t)``
* the zarr's 3x4 intrinsics (``attrs["intrinsics"]["front_1"]``) project ``p_cam`` onto a 640x360 image
* keypoints are (T, 63) = 21 joints x xyz in the MANO / MediaPipe order (0 wrist, 1-4 thumb, 5-8 index,
  9-12 middle, 13-16 ring, 17-20 little finger)
"""
from __future__ import annotations

import numpy as np
from scipy.spatial.transform import Rotation

IMG_W, IMG_H = 640, 360
MIN_DEPTH_M = 0.01  # a joint closer than 1 cm to the camera plane does not count as in the image

FINGER_EDGES: list[tuple[int, int]] = [
    (0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8), (0, 9), (9, 10), (10, 11),
    (11, 12), (0, 13), (13, 14), (14, 15), (15, 16), (0, 17), (17, 18), (18, 19), (19, 20),
]
BONE_NAMES = [f"{a}-{b}" for a, b in FINGER_EDGES]
EE_JOINTS = [0, 5, 9, 13, 17]  # ee pose position = centroid of these joints (verified, 0.000 mm)

# Relabel matrices from egomimic/scripts/mecka_process/mecka_to_zarr.py: the corrected ("post fix")
# relabel used for the right hand and for mono left hands, and the old ("pre fix") left relabel that the
# current generation still uses. Used to re-derive the wrist rotation from the keypoints.
ROT_POST_FIX = np.array([[0, 0, 1], [1, 0, 0], [0, 1, 0]], float)
ROT_PRE_FIX_LEFT = np.array([[0, 0, 1], [-1, 0, 0], [0, -1, 0]], float)


# ------------------------------------------------------------------------------------------ runs
def runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """(start, length) of every run of consecutive True values."""
    mask = np.asarray(mask, bool)
    if not mask.any():
        return []
    d = np.diff(np.concatenate([[0], mask.astype(np.int8), [0]]))
    starts = np.flatnonzero(d == 1)
    ends = np.flatnonzero(d == -1)
    return list(zip(starts.tolist(), (ends - starts).tolist()))


def longest_run(mask: np.ndarray) -> int:
    return max((n for _, n in runs(mask)), default=0)


def dilate(mask: np.ndarray, margin: int) -> np.ndarray:
    """Grow every True frame by ``margin`` frames on both sides."""
    mask = np.asarray(mask, bool)
    if margin <= 0 or not mask.any():
        return mask.copy()
    k = np.ones(2 * margin + 1)
    return np.convolve(mask.astype(float), k, mode="same") > 0


def merge_runs(mask: np.ndarray, gap: int) -> list[tuple[int, int]]:
    """Runs of ``mask`` where gaps of at most ``gap`` False frames are bridged. Returns (start, end)
    with ``end`` exclusive."""
    rs = runs(mask)
    out: list[list[int]] = []
    for s, n in rs:
        if out and s - out[-1][1] <= gap:
            out[-1][1] = s + n
        else:
            out.append([s, s + n])
    return [(a, b) for a, b in out]


# ------------------------------------------------------------------------------------- rotations
def quat_wxyz_to_rot(q: np.ndarray) -> Rotation:
    """wxyz quaternions to scipy Rotations; zero (missing) quaternions become the identity."""
    q = np.asarray(q, float)
    n = np.linalg.norm(q, axis=-1, keepdims=True)
    q = np.where(n == 0, np.array([1.0, 0, 0, 0]), q / np.where(n == 0, 1, n))
    return Rotation.from_quat(q[..., [1, 2, 3, 0]])


def head_steps(head: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Frame-to-frame head translation (m) and geodesic rotation (deg), each of length T - 1.
    Element i is the step from frame i to frame i + 1."""
    if len(head) < 2:
        return np.zeros(0), np.zeros(0)
    step = np.linalg.norm(np.diff(head[:, :3], axis=0), axis=1)
    rot = quat_wxyz_to_rot(head[:, 3:7])
    ang = np.degrees((rot[1:] * rot[:-1].inv()).magnitude())
    return step, ang


def to_camera(head: np.ndarray, pts: np.ndarray) -> np.ndarray:
    """World points (T, N, 3) into the camera frame of ``obs_head_pose`` (T, 7)."""
    rm = quat_wxyz_to_rot(head[:, 3:7]).as_matrix()
    return np.einsum("tji,tnj->tni", rm, pts - head[:, None, :3])


def project(cam: np.ndarray, K: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Camera-frame points (..., 3) to pixel coordinates at 640x360. Returns u, v, z."""
    z = cam[..., 2]
    with np.errstate(divide="ignore", invalid="ignore"):
        u = K[0, 0] * cam[..., 0] / z + K[0, 2]
        v = K[1, 1] * cam[..., 1] / z + K[1, 2]
    return u, v, z


def in_image(u: np.ndarray, v: np.ndarray, z: np.ndarray) -> np.ndarray:
    return (z > MIN_DEPTH_M) & (u >= 0) & (u < IMG_W) & (v >= 0) & (v < IMG_H)


def present_mask(x: np.ndarray) -> np.ndarray:
    """A row carries data: finite and not all zeros (the converter writes a lost hand as zeros)."""
    x = x.reshape(len(x), -1)
    return np.isfinite(x).all(axis=1) & ~np.all(x == 0, axis=1)


# ---------------------------------------------------------------------------------- hand frames
def hand_frame(k3: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """``mecka_to_zarr._unrelabeled_hand_frame``, vectorised over frames. Returns (T, 3, 3) and an
    ok mask (frames where the frame is defined)."""
    wrist = k3[:, 0]
    fwd = k3[:, 9] - wrist
    up = np.cross(k3[:, 5] - wrist, k3[:, 17] - wrist)
    nf, nu = np.linalg.norm(fwd, axis=1), np.linalg.norm(up, axis=1)
    ok = (nf > 1e-6) & (nu > 1e-6)
    fwd = fwd / np.where(nf == 0, 1, nf)[:, None]
    up = up / np.where(nu == 0, 1, nu)[:, None]
    right = np.cross(fwd, up)
    right = right / np.maximum(np.linalg.norm(right, axis=1), 1e-12)[:, None]
    up = np.cross(right, fwd)
    right = -right
    return np.stack([fwd, right, up], axis=2), ok


def rotation_mismatch_deg(k3: np.ndarray, pose: np.ndarray, relabel: np.ndarray) -> np.ndarray:
    """Per-frame angle (deg) between the stored pose rotation and the rotation re-derived from the
    keypoints with ``relabel``. Frames where either is undefined are NaN."""
    T = len(k3)
    out = np.full(T, np.nan)
    if T == 0:
        return out
    rk, ok = hand_frame(k3)
    stored = quat_wxyz_to_rot(pose[:, 3:7]).as_matrix()
    delta = np.einsum("tji,tjk->tik", rk @ relabel, stored)
    good = ok & np.isfinite(delta).all(axis=(1, 2)) & (np.abs(np.linalg.det(delta) - 1) < 1e-3)
    if good.any():
        out[good] = np.degrees(Rotation.from_matrix(delta[good]).magnitude())
    return out


def rotation_consistency(k3: np.ndarray, pose: np.ndarray, relabel: np.ndarray) -> float:
    """Median of ``rotation_mismatch_deg`` (research ``quality_lib.rotation_consistency``)."""
    if len(k3) == 0:
        return float("nan")
    rk, ok = hand_frame(k3)
    stored = quat_wxyz_to_rot(pose[:, 3:7]).as_matrix()
    delta = np.einsum("tji,tjk->tik", rk @ relabel, stored)
    ang = np.degrees(Rotation.from_matrix(delta[ok]).magnitude()) if ok.any() else np.array([np.nan])
    return float(np.median(ang))


# -------------------------------------------------------------------------------------- bones
def bone_lengths(k3: np.ndarray) -> np.ndarray:
    """(T, 20) bone lengths in metres, in FINGER_EDGES order."""
    return np.stack([np.linalg.norm(k3[:, a] - k3[:, b], axis=1) for a, b in FINGER_EDGES], 1)


# -------------------------------------------------------------------------------- idle helpers
def net_speed(p: np.ndarray, pres: np.ndarray, fps: int) -> np.ndarray:
    """Net displacement over a centred 1 s window, m/s. Unlike frame-to-frame speed it does not grow
    with per-frame jitter, so still hands read as still in noisy episodes too."""
    T = len(p)
    h = max(1, fps // 2)
    idx = np.arange(T)
    lo, hi = np.clip(idx - h, 0, T - 1), np.clip(idx + h, 0, T - 1)
    span = np.maximum(hi - lo, 1) / fps
    v = np.linalg.norm(p[hi] - p[lo], axis=1) / span
    return np.where(pres[lo] & pres[hi], v, np.nan)


def articulation_speed(k3: np.ndarray, pres: np.ndarray, fps: int) -> np.ndarray:
    """Largest 1 s net change of a fingertip relative to the wrist (m/s)."""
    rel = k3[:, [4, 8, 12, 16, 20]] - k3[:, [0]]
    with np.errstate(all="ignore"):
        return np.nanmax(np.stack([net_speed(rel[:, j], pres, fps) for j in range(5)], 1), axis=1)


def camera_forward_world(head_row: np.ndarray) -> np.ndarray:
    """The camera's +z (viewing) axis expressed in the world frame, for one pose row."""
    return quat_wxyz_to_rot(head_row[None, 3:7]).as_matrix()[0][:, 2]
