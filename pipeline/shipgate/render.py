"""Keyframes from the preview videos, with projected skeletons drawn as the research's video_checks.py does.

A preview MP4 (``<hash>_video.mp4`` in the bucket, 320x180 at 30 fps in the research sample) has exactly one
video frame per zarr frame, so video frame i is zarr frame i; a video whose frame count differs from
total_frames is not used. Skeletons are projected with ``obs_head_pose`` and the zarr intrinsics at
640x360, and drawn on the frame upscaled to 640x360. When a hand projects entirely outside the image, an
edge marker shows the side of the image it fell off. Published frames are at most 640x360, JPEG quality 80.
"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path

import av
import cv2
import numpy as np

from . import geometry as geo
from .io import Episode
from .signals import Signals

OUT_W, OUT_H = geo.IMG_W, geo.IMG_H
JPEG_QUALITY = 80
COL = {"left": (255, 160, 0), "right": (0, 200, 255)}  # BGR, as in the research overlays


def find_preview(eid: str, dirs: list[str]) -> str | None:
    for d in dirs:
        for name in (f"{eid}.mp4", f"{eid}_video.mp4"):
            p = os.path.join(d, name)
            if os.path.exists(p) and os.path.getsize(p) > 0:
                return p
    return None


def video_frame_count(path: str) -> int:
    with av.open(path) as c:
        vs = c.streams.video[0]
        if vs.frames:
            return int(vs.frames)
        return sum(1 for _ in c.decode(vs))


def read_frames(path: str, frames: set[int]) -> dict[int, np.ndarray]:
    """Decode the requested frames (BGR) in one sequential pass."""
    want = set(int(f) for f in frames)
    out: dict[int, np.ndarray] = {}
    if not want:
        return out
    last = max(want)
    with av.open(path) as c:
        for i, fr in enumerate(c.decode(c.streams.video[0])):
            if i in want:
                out[i] = fr.to_ndarray(format="bgr24")
            if i >= last:
                break
    return out


def to_canvas(img: np.ndarray) -> np.ndarray:
    if img.shape[1] == OUT_W and img.shape[0] == OUT_H:
        return img.copy()
    interp = cv2.INTER_LINEAR if img.shape[1] < OUT_W else cv2.INTER_AREA
    return cv2.resize(img, (OUT_W, OUT_H), interpolation=interp)


def draw_hand(img: np.ndarray, u: np.ndarray, v: np.ndarray, z: np.ndarray, color, thick: int = 2) -> None:
    """Skeleton of one hand at 640x360 pixel coordinates; joints behind the camera are skipped."""
    for a, b in geo.FINGER_EDGES:
        if z[a] > geo.MIN_DEPTH_M and z[b] > geo.MIN_DEPTH_M:
            p1 = (int(round(u[a])), int(round(v[a])))
            p2 = (int(round(u[b])), int(round(v[b])))
            if max(abs(p1[0]), abs(p1[1]), abs(p2[0]), abs(p2[1])) < 20000:
                cv2.line(img, p1, p2, color, thick, cv2.LINE_AA)
    for j in range(21):
        if z[j] > geo.MIN_DEPTH_M:
            p = (int(round(u[j])), int(round(v[j])))
            if abs(p[0]) < 20000 and abs(p[1]) < 20000:
                cv2.circle(img, p, 3, color, -1, cv2.LINE_AA)


def edge_marker(img: np.ndarray, cam_pts: np.ndarray, color, letter: str) -> None:
    """A triangle at the image border pointing to where the hand lies, for a hand fully outside the image.
    The direction is the camera-frame (x, y) of the hand centroid, which also works behind the camera."""
    c = cam_pts.mean(axis=0)
    dx, dy = float(c[0]), float(c[1])
    if c[2] > geo.MIN_DEPTH_M:  # in front of the camera: use the projected direction from the centre
        dx, dy = dx / c[2], dy / c[2]
    n = np.hypot(dx, dy)
    if n < 1e-9:
        dx, dy, n = 0.0, 1.0, 1.0
    dx, dy = dx / n, dy / n
    cx, cy = OUT_W / 2, OUT_H / 2
    m = 18
    tx = (cx - m) / abs(dx) if abs(dx) > 1e-9 else np.inf
    ty = (cy - m) / abs(dy) if abs(dy) > 1e-9 else np.inf
    t = min(tx, ty)
    px, py = cx + dx * t, cy + dy * t
    tip = np.array([px + dx * 12, py + dy * 12])
    perp = np.array([-dy, dx])
    base = np.array([px - dx * 6, py - dy * 6])
    tri = np.array([tip, base + perp * 11, base - perp * 11], np.int32)
    cv2.fillPoly(img, [tri], color, cv2.LINE_AA)
    cv2.polylines(img, [tri], True, (0, 0, 0), 1, cv2.LINE_AA)
    lp = (int(base[0] - dx * 16 - 6), int(base[1] - dy * 16 + 6))
    cv2.putText(img, letter, lp, cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0), 3, cv2.LINE_AA)
    cv2.putText(img, letter, lp, cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 1, cv2.LINE_AA)


def overlay(img: np.ndarray, sig: Signals, frame: int, sides=("left", "right"), markers: bool = True) -> np.ndarray:
    """Canvas (640x360) with the projected skeletons of ``sides`` at ``frame`` and edge markers."""
    out = to_canvas(img)
    for s in sides:
        h = sig.hand(s)
        if h is None or h.u is None or not h.present[frame]:
            continue
        if h.out_of_view[frame]:
            if markers:
                edge_marker(out, h.cam[frame], COL[s], "L" if s == "left" else "R")
        else:
            draw_hand(out, h.u[frame], h.v[frame], h.z[frame], COL[s])
    return out


def encode(img: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".jpg", to_canvas(img), [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY])
    if not ok:
        raise RuntimeError("JPEG encode failed")
    return buf.tobytes()


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write(data: bytes, path: str | Path) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists() or path.read_bytes() != data:
        path.write_bytes(data)


def usable_preview(ep: Episode, dirs: list[str]) -> str | None:
    """The preview path when it exists and has exactly T frames."""
    p = find_preview(ep.id, dirs)
    if p is None:
        return None
    try:
        n = video_frame_count(p)
    except Exception:
        return None
    return p if n == ep.T else None
