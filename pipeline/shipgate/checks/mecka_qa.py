"""mecka_qa: Mecka's own qa block, reproduced from the arrays (baseline; it gates nothing)."""
from __future__ import annotations

from .. import mecka_qa as mq
from ..io import Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec

SPEC = CheckSpec(
    id="mecka_qa",
    name="Mecka's own QA, reproduced",
    kind="baseline",
    severity="info",
    question="Can Mecka's existing per-episode QA be reproduced exactly from the raw arrays?",
    rule=("Recompute the six fields of zarr.attrs[\"qa\"] from the arrays sliced to total_frames and compare "
          "them with the stored values to 1e-9. glitch_frames counts frames where the head moves more than "
          "0.05 m or turns more than 10 degrees from the previous frame, the only exact match among 1,006 rule "
          "variants."),
    params={"glitch_head_step_m": mq.GLITCH_STEP_M, "glitch_head_rot_deg": mq.GLITCH_ROT_DEG,
            "tolerance": mq.EXACT_TOL},
    why=("Reproducing the existing QA exactly is the regression test that shows the gate reads the pipeline the "
         "same way Mecka does, and it exposes three blind spots. The glitch rule ignores the hands, "
         "zero_hand_frames cannot fire on a pipeline that fills lost hands, and the block exists only on the "
         "mono subset, which is not in the database."),
    gaming=("Each field is a maximum or a count of exact events, so smoothing or filling passes all six. The gate "
            "checks look at visibility, the camera frame and bone constancy instead."),
    disposition="none",
    disposition_detail="none; baseline only",
    implementation="pipeline/shipgate/mecka_qa.py",
)


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    c = mq.compute(ep)
    metrics = {f"qa_{k}": v for k, v in c.items()}
    stored = ep.qa
    detail = {"computed": c}
    if stored:
        detail["stored"] = {k: stored.get(k) for k in mq.FIELDS}
        detail["matched"] = {k: (k in stored and mq.matches(c[k], stored[k])) for k in mq.FIELDS}
    return CheckResult(SPEC.id, False, metrics=metrics, detail=detail)
