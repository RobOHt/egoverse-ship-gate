"""metadata: the metadata contract of CONTRIBUTING_DATA.md 6.3, as the validator would apply it."""
from __future__ import annotations

from ..io import Episode
from ..signals import Signals
from .base import CheckResult, CheckSpec

# egomimic/rldb/zarr/required_metadata.py
PLACEHOLDERS = frozenset({"", "unknown", "none", "null", "n/a", "na", "tbd", "todo", "debug", "test", "placeholder",
                          "template", "missing", "nil", "nan", "-", "?", "..."})
REQUIRED = ("task_name", "operator", "lab", "scene", "objects", "vendor_recording_id", "intrinsics")
CANDIDATE_REQUIRED = ("operator", "lab", "scene")

SPEC = CheckSpec(
    id="metadata",
    name="Metadata contract",
    kind="monitor",
    severity="minor",
    question="Does the episode carry the metadata the EgoVerse contract requires?",
    rule=("The episode becomes a candidate when task_name is missing or a placeholder from the repo's own list "
          "(such as \"debug\"), when the operator, lab or scene attribute is absent, or when schema_version is "
          "absent. Only the presence of the operator attribute is checked; its value is never read."),
    params={"placeholder_values": len(PLACEHOLDERS), "requires": "task_name, operator, lab, scene, schema_version"},
    why=("Every current episode says task_name \"debug\" and has no schema_version, so the validator treats it as "
         "legacy and downgrades every metadata problem to a warning. The real task lives only in the database row."),
    gaming=("Any non-placeholder string passes, so a pipeline could write a generic task name. Comparing the zarr "
            "task with the database task would close that gap."),
    disposition="none",
    disposition_detail="none; reported so the contract can be enforced at ingest",
    implementation="pipeline/shipgate/checks/metadata.py",
)


def run(ep: Episode, sig: Signals, params: dict | None = None) -> CheckResult:
    keys = set(ep.attr_keys) or set(ep.attrs.keys())
    tn = ep.attrs.get("task_name")
    placeholder = tn is None or str(tn).strip().lower() in PLACEHOLDERS
    missing = [k for k in REQUIRED if k not in keys]
    cand_missing = [k for k in CANDIDATE_REQUIRED if k not in keys]
    has_schema = "schema_version" in keys
    metrics = {
        "task_name_placeholder": int(placeholder),
        "missing_required_attrs": len(missing),
        "has_schema_version": int(has_schema),
    }
    flagged = placeholder or bool(cand_missing) or not has_schema
    return CheckResult(SPEC.id, flagged, metrics=metrics, detail={"missing_required": missing})
