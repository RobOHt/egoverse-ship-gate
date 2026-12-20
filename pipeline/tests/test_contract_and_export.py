"""Contract validation tests mirroring web/src/data/validate.ts and end-to-end export tests."""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import zarr

from shipgate import audit, export
from test_checks import make_clean_episode

GENERATIONS = {"current", "legacy", "mono"}
PREFIXES = {"flagship", "freeform", "mono"}
SEVERITIES = {"critical", "major", "minor", "info"}
CHECK_KINDS = {"baseline", "gate", "verifier", "monitor"}
DISPOSITIONS = {"drop", "trim", "mark", "review", "none"}


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _check_interval(iv, path: str, issues: list[str]) -> None:
    if not isinstance(iv, dict):
        issues.append(f"{path}: expected object")
        return
    for k in ("rate", "ciLow", "ciHigh"):
        v = iv.get(k)
        if not _is_num(v) or v < -1e-9 or v > 1 + 1e-9:
            issues.append(f"{path}.{k}: invalid fraction {v!r}")
    if not isinstance(iv.get("method"), str):
        issues.append(f"{path}.method: expected string")
    if all(_is_num(iv.get(k)) for k in ("rate", "ciLow", "ciHigh")):
        if iv["ciLow"] > iv["rate"] + 1e-9 or iv["ciHigh"] < iv["rate"] - 1e-9:
            issues.append(f"{path}: interval does not contain rate")


def validate_export_dir(out_dir: Path) -> list[str]:
    """Validate every JSON file in ``out_dir`` against all error + warning rules in web/src/data/validate.ts."""
    issues: list[str] = []
    required_files = [
        "meta.json", "checks.json", "episodes.json", "batch.json",
        "funnel.json", "benchmark.json", "audit.json", "qa_reproduction.json",
    ]
    loaded = {}
    for fn in required_files:
        p = out_dir / fn
        if not p.exists():
            issues.append(f"missing {fn}")
            continue
        raw = p.read_text(encoding="utf-8")
        if "NaN" in raw or "Infinity" in raw:
            issues.append(f"{fn}: contains NaN or Infinity")
        data = json.loads(raw)
        export.assert_no_privacy_leak(data, raw, label=fn)
        loaded[fn] = data

    if len(loaded) < len(required_files):
        return issues

    meta = loaded["meta.json"]
    checks = loaded["checks.json"]
    episodes = loaded["episodes.json"]
    batch = loaded["batch.json"]
    funnel = loaded["funnel.json"]
    benchmark = loaded["benchmark.json"]
    audit_set = loaded["audit.json"]
    qa = loaded["qa_reproduction.json"]

    # meta.json
    for k in ("generatedAt", "dataset", "snapshot", "sample", "headlines"):
        if k not in meta:
            issues.append(f"meta.{k}: missing")
    for g, cnt in meta["sample"]["byGeneration"].items():
        if g not in GENERATIONS or not _is_int(cnt):
            issues.append(f"meta.sample.byGeneration.{g}: invalid")

    # checks.json
    check_ids = set()
    for i, c in enumerate(checks):
        cid = c.get("id")
        if cid in check_ids:
            issues.append(f"checks[{i}]: duplicate id {cid}")
        check_ids.add(cid)
        if c.get("kind") not in CHECK_KINDS:
            issues.append(f"checks[{i}].kind: invalid {c.get('kind')}")
        if c.get("severity") not in SEVERITIES:
            issues.append(f"checks[{i}].severity: invalid {c.get('severity')}")
        if c.get("disposition") not in DISPOSITIONS:
            issues.append(f"checks[{i}].disposition: invalid {c.get('disposition')}")
        for k, v in c.get("params", {}).items():
            if not isinstance(v, (bool, int, float, str)):
                issues.append(f"checks[{i}].params.{k}: bad type {type(v)}")
        for g, gr in c.get("results", {}).get("byGeneration", {}).items():
            if g not in GENERATIONS:
                issues.append(f"checks[{i}].results.byGeneration.{g}: unknown gen")
            if not _is_int(gr.get("episodes")) or not _is_int(gr.get("flagged")):
                issues.append(f"checks[{i}].results.byGeneration.{g}: non-int counts")
            _check_interval(gr.get("interval"), f"checks[{i}].results.byGeneration.{g}.interval", issues)
            if "frameShare" in gr and (not _is_num(gr["frameShare"]) or not (-1e-9 <= gr["frameShare"] <= 1 + 1e-9)):
                issues.append(f"checks[{i}].results.byGeneration.{g}.frameShare: invalid")
        if "floor" in c:
            for pt in c["floor"]["points"]:
                if pt["generation"] not in GENERATIONS or not (-1e-9 <= pt["recall"] <= 1 + 1e-9):
                    issues.append(f"checks[{i}].floor: invalid point")
        if "audit" in c:
            a = c["audit"]
            _check_interval(a.get("precision"), f"checks[{i}].audit.precision", issues)
            if "agreement" in a:
                for k in ("kappa", "ciLow", "ciHigh"):
                    if not _is_num(a["agreement"].get(k)):
                        issues.append(f"checks[{i}].audit.agreement.{k}: not finite")

    # episodes.json + episodes/<id>.json
    ep_ids = set()
    for i, e in enumerate(episodes):
        eid = e["id"]
        if eid in ep_ids:
            issues.append(f"episodes[{i}]: duplicate id {eid}")
        ep_ids.add(eid)
        if e["prefix"] not in PREFIXES:
            issues.append(f"episodes[{i}].prefix: invalid {e['prefix']}")
        if e["generation"] not in GENERATIONS:
            issues.append(f"episodes[{i}].generation: invalid {e['generation']}")
        for f in e["flags"] + e["monitors"]:
            if f not in check_ids:
                issues.append(f"episodes[{i}]: unknown check {f}")
        for mk, mv in e["metrics"].items():
            if mv is not None and not _is_num(mv):
                issues.append(f"episodes[{i}].metrics.{mk}: non-finite {mv!r}")
        if e["hasDetail"]:
            dp = out_dir / "episodes" / f"{eid}.json"
            if not dp.exists():
                issues.append(f"missing detail file {dp.name}")
            else:
                det_raw = dp.read_text(encoding="utf-8")
                det = json.loads(det_raw)
                export.assert_no_privacy_leak(det, det_raw, label=dp.name)
                s = det["series"]
                n = len(s["t"])
                for arr_name, arr_val in (
                    ("headSpeed", s["headSpeed"]),
                    ("headRotSpeed", s["headRotSpeed"]),
                    ("wristSpeedWorld.left", s["wristSpeedWorld"]["left"]),
                    ("wristSpeedWorld.right", s["wristSpeedWorld"]["right"]),
                    ("wristSpeedCamera.left", s["wristSpeedCamera"]["left"]),
                    ("wristSpeedCamera.right", s["wristSpeedCamera"]["right"]),
                    ("outOfView.left", s["outOfView"]["left"]),
                    ("outOfView.right", s["outOfView"]["right"]),
                    ("boneDev.left", s["boneDev"]["left"]),
                    ("boneDev.right", s["boneDev"]["right"]),
                ):
                    if len(arr_val) != n:
                        issues.append(f"{dp.name} series.{arr_name}: len {len(arr_val)} != {n}")
                for kf in det["keyframes"]:
                    if not (out_dir / kf["image"]).exists():
                        issues.append(f"{dp.name}: missing keyframe file {kf['image']}")

    # cross-file checks
    for h in meta["headlines"]:
        if h["checkId"] not in check_ids:
            issues.append(f"meta.headline {h['id']}: unknown checkId {h['checkId']}")
        if h.get("exampleEpisodeId") and h["exampleEpisodeId"] not in ep_ids:
            issues.append(f"meta.headline {h['id']}: unknown exampleEpisodeId")
    for c in checks:
        for eid in c["exampleEpisodeIds"]:
            if eid not in ep_ids:
                issues.append(f"check {c['id']}: unknown example {eid}")

    # batch.json
    if batch["n"] != len(batch["episodeIds"]):
        issues.append("batch.n != len(batch.episodeIds)")
    if sum(1 for e in episodes if e["inRandomActiveBatch"]) != batch["n"]:
        issues.append("inRandomActiveBatch count != batch.n")
    _check_interval(batch["before"]["interval"], "batch.before.interval", issues)
    _check_interval(batch["after"]["interval"], "batch.after.interval", issues)
    if batch["before"]["decision"] not in ("ship", "no-ship") or batch["after"]["decision"] not in ("ship", "no-ship"):
        issues.append("batch decision invalid")
    for eid in batch["episodeIds"]:
        if eid not in ep_ids:
            issues.append(f"batch episode {eid} not in episodes.json")
    for r in batch["before"]["byRule"]:
        if r["checkId"] not in check_ids:
            issues.append(f"batch.before.byRule unknown {r['checkId']}")
    for d in batch["dispositions"]:
        if d["checkId"] not in check_ids or d["action"] not in DISPOSITIONS:
            issues.append(f"batch.dispositions invalid {d}")

    # funnel.json
    for st in funnel["stages"]:
        if not _is_num(st.get("hours")):
            issues.append(f"funnel stage {st.get('id')} invalid hours")
    for ls in funnel["losses"]:
        if not _is_num(ls.get("hours")):
            issues.append(f"funnel loss {ls.get('id')} invalid hours")

    # benchmark.json
    defect_ids = {d["id"] for d in benchmark["defects"]}
    for r in benchmark["results"]:
        if r["defectId"] not in defect_ids:
            issues.append(f"benchmark result unknown defect {r['defectId']}")
        if r["generation"] not in GENERATIONS:
            issues.append(f"benchmark result unknown gen {r['generation']}")
        if not (-1e-9 <= r["recall"] <= 1 + 1e-9):
            issues.append(f"benchmark result recall out of range {r['recall']}")
    for cmp in benchmark["comparisons"]:
        if not (-1e-9 <= cmp["mcnemarP"] <= 1 + 1e-9):
            issues.append(f"benchmark comparison bad p {cmp['mcnemarP']}")

    # audit.json
    rev_ids = {r["id"] for r in audit_set["reviewers"]}
    for item in audit_set["items"]:
        if item["checkId"] not in check_ids:
            issues.append(f"audit item {item['id']} unknown check {item['checkId']}")
        if not item["images"]:
            issues.append(f"audit item {item['id']} has no images")
        for img in item["images"]:
            if not (out_dir / img).exists():
                issues.append(f"audit item {item['id']} missing image {img}")
        for opt in item["defectOptions"]:
            if opt not in item["options"]:
                issues.append(f"audit item {item['id']} defectOption not in options")
        for lab in item["labels"]:
            if lab["reviewer"] not in rev_ids:
                issues.append(f"audit item {item['id']} unknown reviewer {lab['reviewer']}")
            if lab["label"] not in item["options"]:
                issues.append(f"audit item {item['id']} label not in options")

    # qa_reproduction.json
    if not _is_int(qa["episodes"]):
        issues.append("qa.episodes not int")
    for f in qa["fields"]:
        if not _is_int(f["matched"]) or not _is_num(f["maxAbsDiff"]):
            issues.append(f"qa.fields.{f.get('field')} invalid")

    return issues


def _save_episode_zarr(ep, store_path: Path):
    g = zarr.open_group(str(store_path), mode="w")
    g.attrs.update(ep.attrs)
    g.create_array("obs_head_pose", data=ep.head)
    for s in ("left", "right"):
        g.create_array(f"{s}.obs_keypoints", data=ep.kp[s].reshape(ep.T, 63))
        g.create_array(f"{s}.obs_wrist_pose", data=ep.wrist[s])
        g.create_array(f"{s}.obs_ee_pose", data=ep.ee[s])


def test_end_to_end_synthetic_export_passes_contract(tmp_path):
    raw_dir = tmp_path / "raw"
    (raw_dir / "freeform").mkdir(parents=True)
    (raw_dir / "mono").mkdir(parents=True)

    # Create 2 clean current episodes + 1 placeholder current + 2 clean mono episodes (600 frames for bench)
    for idx in range(3):
        ep = make_clean_episode(T=600, generation="current", left_convention="pre_fix")
        ep.id = f"10000000000000000000000{idx}"
        ep.attrs["operator"] = f"synthetic_op_secret_{idx:04d}"
        if idx == 2:
            ep.head[:] = ep.head[0]
        _save_episode_zarr(ep, raw_dir / "freeform" / f"{ep.id}.zarr")

    for idx in range(2):
        ep = make_clean_episode(T=600, generation="mono", left_convention="post_fix")
        ep.id = f"20000000000000000000000{idx}"
        ep.attrs["operator"] = f"synthetic_mono_secret_{idx:04d}"
        _save_episode_zarr(ep, raw_dir / "mono" / f"{ep.id}.zarr")

    out_dir = tmp_path / "out"
    audit_cache = tmp_path / "audit_cache"
    manifest_path = tmp_path / "bench_manifest.json"
    summary = export.build_all(
        raw_dir=raw_dir,
        out_dir=out_dir,
        audit_cache_dir=audit_cache,
        manifest_path=manifest_path,
        workers=1,
        allow_missing_audit=True,
    )
    assert summary["episodes"] == 5
    issues = validate_export_dir(out_dir)
    assert issues == [], f"Contract issues: {issues}"
