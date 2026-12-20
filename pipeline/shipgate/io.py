"""Read EgoVerse zarr v3 episodes from a local directory.

An episode is a ``<hash>.zarr`` store with eight arrays (``obs_head_pose``, ``{left,right}.obs_keypoints``,
``{left,right}.obs_wrist_pose``, ``{left,right}.obs_ee_pose`` and ``annotations``) plus JPEG frames that this
package never needs. Every numeric array is sliced to ``[:total_frames]``, as CONTRIBUTING_DATA.md 6.2
requires, because mono arrays are zero padded to 3,600 rows.

Three generations sit in Mecka's bucket and are told apart by their attributes:

* ``mono``: carries Mecka's own ``qa`` block
* ``legacy``: no ``task_name`` attribute (a ``task`` attribute instead), unsharded 100 row chunks
* ``current``: everything else (``task_name`` present, always "debug" in the research sample)

Person-level fields (``user_id``, ``operator`` and friends) are dropped at load time and never reach the
rest of the package. Their values are kept in a process-local set only so that the exporter can prove
none of them appears in any output file.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterator

import numpy as np
import zarr

SIDES = ("left", "right")
NUMERIC_KEYS = (
    "obs_head_pose",
    "left.obs_keypoints",
    "right.obs_keypoints",
    "left.obs_wrist_pose",
    "right.obs_wrist_pose",
    "left.obs_ee_pose",
    "right.obs_ee_pose",
)
# Attribute names that identify a person. Dropped on load; their values are remembered (in memory
# only) so the export can assert that none of them leaks into a published file.
PERSON_FIELDS = frozenset({"user_id", "operator", "operator_id", "operator_name", "annotator", "worker_id",
                           "collector", "collector_id", "uploader", "email"})
SEEN_PERSON_VALUES: set[str] = set()
SUBSET_ORDER = ("sample49", "flagship", "freeform", "mono")
HASH_RE = re.compile(r"^[0-9a-f]{24}$")


@dataclass
class Episode:
    id: str
    subset: str
    prefix: str
    generation: str
    T: int
    fps: int
    K: np.ndarray | None
    head: np.ndarray
    kp: dict[str, np.ndarray | None]
    wrist: dict[str, np.ndarray | None]
    ee: dict[str, np.ndarray | None]
    annotations: list
    attrs: dict
    stored_rows: dict[str, int] = field(default_factory=dict)
    pad_zero_rows: dict[str, int] = field(default_factory=dict)
    path: str = ""
    attr_keys: list[str] = field(default_factory=list)  # attribute names as stored (names only, no values)

    @property
    def seconds(self) -> float:
        return self.T / self.fps if self.fps else 0.0

    @property
    def qa(self) -> dict | None:
        q = self.attrs.get("qa")
        return dict(q) if isinstance(q, dict) else None


def detect_generation(attrs: dict) -> str:
    if "qa" in attrs:
        return "mono"
    if "task_name" not in attrs:
        return "legacy"
    return "current"


def _strip_person_fields(obj):
    """Copy of ``obj`` without person fields at any depth; their values go to SEEN_PERSON_VALUES."""
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if str(k).lower() in PERSON_FIELDS:
                if isinstance(v, (str, int)) and str(v).strip():
                    SEEN_PERSON_VALUES.add(str(v))
                continue
            out[k] = _strip_person_fields(v)
        return out
    if isinstance(obj, list):
        return [_strip_person_fields(v) for v in obj]
    return obj


def intrinsics_3x3(attrs: dict) -> np.ndarray | None:
    intr = attrs.get("intrinsics") or {}
    raw = intr.get("front_1") if isinstance(intr, dict) else None
    if raw is None and isinstance(intr, dict) and intr:
        raw = next(iter(intr.values()))
    if raw is None:
        return None
    k = np.asarray(raw, dtype=float)
    if k.ndim != 2 or k.shape[0] < 3 or k.shape[1] < 3:
        return None
    return k[:3, :3]


def _parse_annotations(raw_values) -> list:
    recs = []
    for raw in raw_values:
        try:
            if isinstance(raw, (bytes, bytearray)):
                raw = raw.decode("utf-8")
            recs.append(json.loads(raw))
        except Exception:
            recs.append(None)
    return recs


def load_episode(path: str | os.PathLike, subset: str = "", prefix: str | None = None) -> Episode:
    """Load one ``<hash>.zarr`` store. ``prefix`` is the bucket prefix (flagship, freeform or mono) when
    known; otherwise it is taken from ``subset`` when that names a prefix."""
    path = str(path)
    g = zarr.open_group(path, mode="r")
    raw_attrs = dict(g.attrs)
    attr_keys = sorted(str(k) for k in raw_attrs)
    attrs = _strip_person_fields(raw_attrs)
    del raw_attrs
    T = int(attrs["total_frames"])
    fps = int(attrs.get("fps") or 30)
    keys = set(g.array_keys())
    arrays: dict[str, np.ndarray | None] = {}
    stored: dict[str, int] = {}
    pad_zero: dict[str, int] = {}
    for k in NUMERIC_KEYS:
        if k not in keys:
            arrays[k] = None
            continue
        full = np.asarray(g[k][:], dtype=np.float64)
        stored[k] = int(full.shape[0])
        tail = full[T:]
        pad_zero[k] = int(np.all(tail.reshape(len(tail), -1) == 0, axis=1).sum()) if len(tail) else 0
        arrays[k] = full[:T]
    ann = _parse_annotations(g["annotations"][:]) if "annotations" in keys else []
    gen = detect_generation(attrs)
    name = os.path.basename(path.rstrip("/\\"))
    eid = name[:-5] if name.endswith(".zarr") else name
    if prefix is None:
        prefix = subset if subset in ("flagship", "freeform", "mono") else ("mono" if gen == "mono" else "freeform")
    head = arrays["obs_head_pose"]
    if head is None:
        head = np.zeros((T, 7))
        head[:, 3] = 1.0
    kp = {s: (arrays[f"{s}.obs_keypoints"].reshape(T, 21, 3) if arrays[f"{s}.obs_keypoints"] is not None else None)
          for s in SIDES}
    return Episode(
        id=eid, subset=subset, prefix=prefix, generation=gen, T=T, fps=fps, K=intrinsics_3x3(attrs), head=head,
        kp=kp, wrist={s: arrays[f"{s}.obs_wrist_pose"] for s in SIDES}, ee={s: arrays[f"{s}.obs_ee_pose"] for s in SIDES},
        annotations=ann, attrs=attrs, stored_rows=stored, pad_zero_rows=pad_zero, path=path, attr_keys=attr_keys,
    )


def iter_episode_paths(root: str | os.PathLike) -> Iterator[tuple[str, str]]:
    """(subset, path) for every ``<hash>.zarr`` store under ``root``. A store directly under ``root``
    gets the subset ``""``; stores in subfolders get the subfolder name. Known research subsets come
    first, in the research order, so episode order is stable."""
    root = Path(root)
    direct = sorted(p for p in root.glob("*.zarr") if p.is_dir())
    for p in direct:
        yield "", str(p)
    subs = [p for p in root.iterdir() if p.is_dir() and not p.name.endswith(".zarr")]
    subs.sort(key=lambda p: (SUBSET_ORDER.index(p.name) if p.name in SUBSET_ORDER else len(SUBSET_ORDER), p.name))
    for sub in subs:
        for p in sorted(sub.glob("*.zarr")):
            if p.is_dir():
                yield sub.name, str(p)


def prefix_lookup(inventory_path: str | os.PathLike | None) -> dict[str, str]:
    """episode hash -> bucket prefix (flagship, freeform or mono) from the bucket inventory JSON."""
    if not inventory_path or not os.path.exists(inventory_path):
        return {}
    inv = json.load(open(inventory_path, encoding="utf-8"))
    out: dict[str, str] = {}
    for prefix, v in inv.items():
        name = prefix.rstrip("/").split("/")[-1]
        short = "mono" if name.startswith("mono") else name
        for d in v.get("zarr_dirs", []):
            if d.endswith(".zarr/"):
                out.setdefault(d[:-6], short)
    return out
