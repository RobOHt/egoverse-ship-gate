"""Run every check over every episode and keep a compact, serialisable record per episode.

Records are cached under ``pipeline/.work/`` keyed by a hash of the package source and the episode store
list, so a rebuild only recomputes when code or data change.
"""
from __future__ import annotations

import hashlib
import os
import pickle
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from . import geometry as geo
from . import signals
from .checks import FLAG_IDS, MONITOR_IDS, run_all
from .io import Episode, iter_episode_paths, load_episode

PKG_DIR = Path(__file__).resolve().parent
WORK_DIR = PKG_DIR.parent / ".work"
MASK_CHECKS = ("hand_out_of_view", "slam_jump", "wrist_teleport", "skeleton_break", "idle", "zero_rows",
               "placeholder_head_pose")


@dataclass
class EpisodeRecord:
    id: str
    subset: str
    prefix: str
    generation: str
    T: int
    fps: int
    path: str
    flags: list[str]
    monitors: list[str]
    metrics: dict
    events: list[dict]
    details: dict
    mask_runs: dict = field(default_factory=dict)  # check id -> [(start, end)] of flagged frames
    applicable: dict = field(default_factory=dict)
    qa_stored: dict | None = None
    qa_computed: dict | None = None
    task: str | None = None
    duration_attr: float | None = None

    @property
    def seconds(self) -> float:
        return self.T / self.fps if self.fps else 0.0

    def mask(self, check_id: str) -> np.ndarray:
        m = np.zeros(self.T, bool)
        for a, b in self.mask_runs.get(check_id, []):
            m[a:b] = True
        return m


def record_from_results(ep: Episode, res: dict) -> EpisodeRecord:
    metrics: dict = {}
    for r in res.values():
        for k, v in r.metrics.items():
            if isinstance(v, (np.floating, np.integer)):
                v = v.item()
            metrics[k] = v
    events = []
    for r in res.values():
        for e in r.events:
            events.append({"checkId": e.check_id, "startFrame": int(e.start), "endFrame": int(e.end), "label": e.label,
                           "severity": e.severity, "side": e.side, "frame": None if e.frame is None else int(e.frame)})
    mask_runs = {}
    for cid in MASK_CHECKS:
        r = res.get(cid)
        if r is not None and r.frame_mask is not None and r.frame_mask.any():
            mask_runs[cid] = [(s, s + n) for s, n in geo.runs(r.frame_mask)]
    task = ep.attrs.get("task_name")
    if task is not None and str(task).strip().lower() in ("debug", ""):
        task = None
    dur = ep.attrs.get("duration")
    return EpisodeRecord(
        id=ep.id, subset=ep.subset, prefix=ep.prefix, generation=ep.generation, T=ep.T, fps=ep.fps, path=ep.path,
        flags=[c for c in FLAG_IDS if res[c].flagged], monitors=[c for c in MONITOR_IDS if res[c].flagged],
        metrics=metrics, events=events, details={c: r.detail for c, r in res.items() if r.detail},
        mask_runs=mask_runs, applicable={c: r.applicable for c, r in res.items()},
        qa_stored=ep.qa, qa_computed=res["mecka_qa"].detail.get("computed"), task=task,
        duration_attr=float(dur) if isinstance(dur, (int, float)) else None,
    )


def analyze_episode(ep: Episode, params: dict | None = None) -> EpisodeRecord:
    sig = signals.compute(ep)
    return record_from_results(ep, run_all(ep, sig, params))


def _job(args):
    subset, path, prefix = args
    ep = load_episode(path, subset=subset, prefix=prefix)
    return analyze_episode(ep)


def code_hash() -> str:
    h = hashlib.sha256()
    for p in sorted(PKG_DIR.rglob("*.py")):
        h.update(p.name.encode())
        h.update(p.read_bytes())
    return h.hexdigest()[:16]


def analyze_root(root: str, prefixes: dict[str, str] | None = None, workers: int = 4,
                 use_cache: bool = True) -> list[EpisodeRecord]:
    """Analyse every store under ``root``. ``prefixes`` maps episode hash to its bucket prefix."""
    prefixes = prefixes or {}
    items = []
    for subset, path in iter_episode_paths(root):
        eid = os.path.basename(path)[:-5]
        # a research subset folder names the prefix it was fetched from; the inventory only resolves the
        # others (sample49), because a hash can exist under both flagship/ and freeform/
        pref = subset if subset in ("flagship", "freeform", "mono") else prefixes.get(eid)
        items.append((subset, path, pref))
    key = hashlib.sha256((code_hash() + "|" + "|".join(f"{s}:{p}:{x}" for s, p, x in items)).encode()).hexdigest()[:16]
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    cache = WORK_DIR / f"analysis_{key}.pkl"
    if use_cache and cache.exists():
        return pickle.loads(cache.read_bytes())
    if workers > 1:
        with ProcessPoolExecutor(max_workers=workers) as ex:
            recs = list(ex.map(_job, items, chunksize=4))
    else:
        recs = [_job(i) for i in items]
    cache.write_bytes(pickle.dumps(recs))
    return recs
