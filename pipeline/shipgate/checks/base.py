"""Shared types for the checks.

A check is a module with a ``SPEC`` (what it answers, its rule in words, its parameters, why it matters,
how it can be gamed and what to do with a flagged episode) and a ``run(ep, sig, params)`` function that
returns a ``CheckResult``. Rules read the shared per-frame signals (``shipgate.signals``) so the episode
pages, the gate and the planted-defect benchmark all see the same numbers.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

KINDS = ("baseline", "gate", "verifier", "monitor")
SEVERITIES = ("critical", "major", "minor", "info")
DISPOSITIONS = ("drop", "trim", "mark", "review", "none")


@dataclass(frozen=True)
class CheckSpec:
    id: str
    name: str
    kind: str
    severity: str
    question: str
    rule: str
    params: dict
    why: str
    gaming: str
    disposition: str
    disposition_detail: str
    implementation: str
    version: str = "v1"

    def __post_init__(self):
        assert self.kind in KINDS, self.kind
        assert self.severity in SEVERITIES, self.severity
        assert self.disposition in DISPOSITIONS, self.disposition


@dataclass
class Event:
    check_id: str
    start: int
    end: int  # exclusive
    label: str
    severity: str
    side: str | None = None
    frame: int | None = None  # the most telling frame inside the event, for keyframes


@dataclass
class CheckResult:
    check_id: str
    flagged: bool
    metrics: dict = field(default_factory=dict)
    events: list[Event] = field(default_factory=list)
    frame_mask: np.ndarray | None = None  # frames the rule flags (frame-level checks)
    applicable: bool = True
    detail: dict = field(default_factory=dict)  # check-specific facts for dispositions and audits


def fmt_s(frames: int, fps: int) -> str:
    return f"{frames / fps:.1f} s"
