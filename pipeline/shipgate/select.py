"""Deterministic choice of detail episodes, clean examples and audit candidate pools.

Everything here depends only on the analysis records and a seed, so ``audit run``, ``build`` and the
preview download plan always agree on which episodes and frames are involved.
"""
from __future__ import annotations

import hashlib

import numpy as np

from .analyze import EpisodeRecord

SEED = 20261218
AUDIT_CHECKS = ("hand_out_of_view", "placeholder_head_pose", "slam_jump", "skeleton_break")
N_CLEAN_CURRENT = 15
N_CLEAN_MONO = 5
CONTROL_POOL = 30  # candidate control episodes per check, before privacy and video exclusions


def ep_rng(eid: str, salt: str) -> np.random.Generator:
    h = int(hashlib.sha256(f"{SEED}:{salt}:{eid}".encode()).hexdigest()[:16], 16)
    return np.random.default_rng(h)


def ordering(records: list[EpisodeRecord], generation: str = "current") -> list[str]:
    ids = sorted(r.id for r in records if r.generation == generation)
    rng = np.random.default_rng(SEED)
    return [ids[i] for i in rng.permutation(len(ids))]


def clean_examples(records: list[EpisodeRecord]) -> list[str]:
    by = {r.id: r for r in records}
    cur = [i for i in ordering(records, "current") if not by[i].flags][:N_CLEAN_CURRENT]
    mono = [i for i in ordering(records, "mono") if not by[i].flags][:N_CLEAN_MONO]
    return cur + mono


def detail_ids(records: list[EpisodeRecord]) -> list[str]:
    flagged = [r.id for r in records if r.flags]
    return sorted(set(flagged) | set(clean_examples(records)))


def control_pool(records: list[EpisodeRecord], check_id: str, n: int = CONTROL_POOL) -> list[str]:
    """Unflagged (for this check) current-generation episodes in the shared seeded order."""
    by = {r.id: r for r in records}
    return [i for i in ordering(records, "current") if check_id not in by[i].flags][:n]


def flagged_pool(records: list[EpisodeRecord], check_id: str) -> list[str]:
    return sorted(r.id for r in records if r.generation == "current" and check_id in r.flags)


def video_ids(records: list[EpisodeRecord]) -> list[str]:
    """Episodes whose preview video the build uses (keyframes and audit items)."""
    by = {r.id: r for r in records}
    need = {i for i in detail_ids(records) if by[i].generation in ("current", "legacy")}
    for c in AUDIT_CHECKS:
        need |= set(flagged_pool(records, c))
        need |= set(control_pool(records, c))
    return sorted(need)
