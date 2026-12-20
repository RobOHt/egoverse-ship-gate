"""The checks of the ship gate, in the order the plan lists them."""
from __future__ import annotations

from . import (annotation_coverage, derived_streams, head_pose, idle, jitter, mecka_qa, metadata, skeleton, slam_jump,
               visibility, wrist_teleport, zero_rows)
from .base import CheckResult, CheckSpec, Event

MODULES = [mecka_qa, visibility, head_pose, slam_jump, wrist_teleport, skeleton, derived_streams, zero_rows, jitter,
           idle, annotation_coverage, metadata]
SPECS: dict[str, CheckSpec] = {m.SPEC.id: m.SPEC for m in MODULES}
RUNNERS = {m.SPEC.id: m.run for m in MODULES}
GATE_IDS = [s.id for s in SPECS.values() if s.kind == "gate"]
VERIFIER_IDS = [s.id for s in SPECS.values() if s.kind == "verifier"]
MONITOR_IDS = [s.id for s in SPECS.values() if s.kind == "monitor"]
FLAG_IDS = GATE_IDS + VERIFIER_IDS  # checks whose failures go into EpisodeRow.flags

__all__ = ["CheckResult", "CheckSpec", "Event", "SPECS", "RUNNERS", "GATE_IDS", "VERIFIER_IDS", "MONITOR_IDS",
           "FLAG_IDS", "run_all"]


def run_all(ep, sig=None, params: dict | None = None) -> dict[str, CheckResult]:
    """Run every check on one episode. ``params`` maps check id to parameter overrides."""
    from .. import signals

    sig = sig if sig is not None else signals.compute(ep)
    params = params or {}
    return {cid: fn(ep, sig, params.get(cid)) for cid, fn in RUNNERS.items()}
