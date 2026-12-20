"""annotations: language span coverage (annotation_v1 spans stored in the zarr)."""
from __future__ import annotations

import numpy as np

from .. import geometry as geo
from ..io import Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec

SPEC = CheckSpec(
    id="annotations",
    name="Annotation coverage",
    kind="monitor",
    severity="minor",
    question="Does the episode carry usable language spans?",
    rule=("Parse the annotation_v1 spans. The episode becomes a candidate when it has no span at all, or exactly "
          "one span that covers the whole episode (more than 99% of frames), which CONTRIBUTING_DATA.md 8.1 asks "
          "contributors not to write."),
    params={"whole_episode_coverage": 0.99},
    why=("Language-conditioned training needs spans that describe sub-steps. Every mono episode has one "
         "task-level sentence over the whole clip, and the active flagship clips in the sample have none."),
    gaming=("Splitting one sentence into several identical spans passes the rule, so the distinct-text count is "
            "reported next to it."),
    disposition="none",
    disposition_detail="none; reported so a buyer can filter",
    implementation="pipeline/shipgate/checks/annotation_coverage.py",
)


def annotation_metrics(records: list, T: int, fps: int) -> dict:
    """Research ``quality_lib.annotation_metrics``: records are dicts with text, start_idx and end_idx."""
    out = {"ann_n": len(records)}
    bad = 0
    cover = np.zeros(T, np.int16)
    lens, texts = [], []
    for r in records:
        if not isinstance(r, dict) or not isinstance(r.get("start_idx"), int) or not isinstance(r.get("end_idx"), int) \
                or not isinstance(r.get("text"), str):
            bad += 1
            continue
        s, e = r["start_idx"], r["end_idx"]
        if not (0 <= s <= e <= T):
            bad += 1
        s, e = max(0, s), min(T, e)
        if e > s:
            cover[s:e] += 1
            lens.append((e - s) / fps)
        texts.append(r["text"].strip())
    out["ann_malformed"] = bad
    out["ann_coverage"] = float((cover > 0).mean()) if T else 0.0
    gaps = geo.runs(cover == 0)
    out["ann_longest_gap_s"] = round(max((n for _, n in gaps), default=0) / fps, 3)
    out["ann_whole_episode_single_span"] = int(len(records) == 1 and out["ann_coverage"] > 0.99)
    out["ann_distinct_text"] = len(set(texts))
    return out


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    m = annotation_metrics(ep.annotations, ep.T, ep.fps)
    flagged = m["ann_n"] == 0 or m["ann_whole_episode_single_span"] == 1
    return CheckResult(SPEC.id, flagged, metrics=m)
