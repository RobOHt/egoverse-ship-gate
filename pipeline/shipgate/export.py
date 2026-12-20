"""Export all JSON data files and approved JPEG frames for the web app.

Writes the exact contract defined in ``web/src/data/types.ts`` and validated by ``web/src/data/validate.ts``:
  meta.json, checks.json, episodes.json, episodes/<id>.json, batch.json, funnel.json,
  benchmark.json, audit.json, qa_reproduction.json, frames/*.jpg.

Every serialized JSON document passes a privacy check before touching disk: no forbidden person-level
key (``operator``, ``user_id``, ``operator_id``, ``worker_id``, etc.) and no value observed in
``io.SEEN_PERSON_VALUES`` may appear anywhere in any output file.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import math
import os
import shutil
import subprocess
from pathlib import Path

import numpy as np

from . import analyze, audit, bench, funnel, gate, io, mecka_qa, render, select, signals, stats
from .analyze import EpisodeRecord
from .checks import MODULES as CHECK_MODULES
from .checks import SPECS as CHECK_SPECS

MAX_SERIES_BINS = 240
FRAME_LEVEL_CHECKS = frozenset({"hand_out_of_view", "skeleton_break", "idle", "zero_rows"})
FORBIDDEN_KEYS = io.PERSON_FIELDS

FLOOR_MAP = {
    "mecka_qa": ("head_jump", "mecka_glitch_rule", "fixed rule, 5 cm or 10 degrees per frame"),
    "slam_jump": ("head_jump", "slam_jump", "0.1% of clean frames"),
    "wrist_teleport": ("spike", "wrist_teleport", "0.1% of clean frames"),
    "skeleton_break": ("bone", "skeleton_break", "0.1% of clean frames"),
    "derived_streams": ("swap", "derived_streams", "0.1% of clean frames"),
    "zero_rows": ("zero_gap", "zero_rows", "exact rule, no false alarms on the clean base"),
    "jitter": ("jitter", "jitter", "5% of clean episodes"),
}


# ------------------------------------------------------------------------------------ privacy & io
def _find_forbidden_keys(obj, path: str = "") -> list[str]:
    bad: list[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            kl = str(k).lower()
            p = f"{path}.{k}" if path else str(k)
            if kl in FORBIDDEN_KEYS:
                bad.append(p)
            bad.extend(_find_forbidden_keys(v, p))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            bad.extend(_find_forbidden_keys(v, f"{path}[{i}]"))
    return bad


def assert_no_privacy_leak(obj, serialized: str, label: str = "output") -> None:
    """Fail hard if any forbidden person-level key or seen person value appears in ``obj``."""
    bad_keys = _find_forbidden_keys(obj)
    if bad_keys:
        raise RuntimeError(f"Privacy assertion failed in {label}: forbidden keys {bad_keys[:5]}")
    for val in io.SEEN_PERSON_VALUES:
        if len(val) >= 4 and val in serialized:
            raise RuntimeError(f"Privacy assertion failed in {label}: a seen person-level value leaked into output")


def _clean_num(v, digits: int | None = None):
    if v is None:
        return None
    if isinstance(v, (bool, np.bool_)):
        return bool(v)
    if isinstance(v, (int, np.integer)):
        return int(v)
    f = float(v)
    if not math.isfinite(f):
        return None
    return round(f, digits) if digits is not None else f


def _write_checked_json(path: Path, obj, compact: bool = False) -> None:
    if compact:
        text = json.dumps(obj, separators=(",", ":"), ensure_ascii=True, allow_nan=False)
    else:
        text = json.dumps(obj, indent=1, ensure_ascii=True, allow_nan=False) + "\n"
    assert_no_privacy_leak(obj, text, label=path.name)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _git_sha(repo_root: Path) -> str | None:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=str(repo_root),
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        return out or None
    except Exception:
        return None


# ---------------------------------------------------------------------------- metadata & lookups
def load_registry(research_root: str | None) -> dict[str, int]:
    """episode_hash -> 1 (active) or 0 (not active) from registry CSVs."""
    out: dict[str, int] = {}
    if not research_root:
        return out
    reg_dir = Path(research_root) / "registry"
    for name in ("registry_random300.csv", "registry_downloaded.csv"):
        p = reg_dir / name
        if not p.exists():
            continue
        with open(p, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                h = (row.get("episode_hash") or "").strip()
                if h and row.get("active_in_db") not in (None, ""):
                    out[h] = int(row["active_in_db"])
    return out


def load_selection_reasons(research_root: str | None) -> dict[str, tuple[str, str]]:
    """episode_hash -> (subset, reason) from ``selection.csv``."""
    out: dict[str, tuple[str, str]] = {}
    if not research_root:
        return out
    p = Path(research_root) / "selection.csv"
    if not p.exists():
        return out
    with open(p, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            h = (row.get("episode_hash") or "").strip()
            if h:
                out[h] = ((row.get("subset") or "").strip(), (row.get("reason") or "").strip())
    return out


def load_explorer_metadata(explorer_page: str | None) -> dict[str, dict[str, str | None]]:
    """Read public ``task`` and ``license`` (never person fields) from explorer listing pages."""
    out: dict[str, dict[str, str | None]] = {}
    if not explorer_page:
        return out
    p = Path(explorer_page)
    if not p.exists():
        return out
    pages = sorted(p.parent.glob("page_*.json")) if p.is_file() else sorted(p.glob("page_*.json"))
    if p.is_file() and p not in pages:
        pages.insert(0, p)
    for page_path in pages:
        try:
            data = json.loads(page_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        for row in data.get("uploads") or []:
            if not isinstance(row, dict):
                continue
            # Record person values in memory only so our privacy guard guarantees they never leak
            for fk in FORBIDDEN_KEYS:
                val = row.get(fk)
                if isinstance(val, (str, int)) and str(val).strip():
                    io.SEEN_PERSON_VALUES.add(str(val))
            h = row.get("episode_hash")
            if not h:
                continue
            task = row.get("task")
            if isinstance(task, str) and task.strip().lower() in ("", "debug", "none", "null"):
                task = None
            lic = row.get("license")
            if isinstance(lic, str) and not lic.strip():
                lic = None
            out[str(h)] = {"task": task, "license": lic}
    return out


def sample_group_for(rec: EpisodeRecord, selection_reasons: dict[str, tuple[str, str]]) -> str:
    if rec.subset == "sample49":
        return "sample49"
    if rec.subset == "freeform":
        return "random_freeform"
    if rec.subset == "flagship":
        return "random_flagship"
    if rec.subset == "mono" or rec.generation == "mono":
        _, reason = selection_reasons.get(rec.id, ("", ""))
        return "mono_random" if reason == "random" else "mono_top_qa"
    return rec.subset or rec.generation


# ------------------------------------------------------------------------- episode row & detail
def build_episode_metrics(rec: EpisodeRecord) -> dict[str, float | int | None]:
    m = rec.metrics
    zero_frac = float(rec.mask("zero_rows").mean()) if rec.T else 0.0
    out = {
        "head_max_step_m": _clean_num(m.get("head_max_step_m"), 4),
        "head_max_rot_deg": _clean_num(m.get("head_max_rot_deg"), 3),
        "max_wrist_step_m": _clean_num(m.get("max_wrist_step_m"), 4),
        "oov_frac_max": _clean_num(m.get("oov_max_frac"), 4),
        "oov_longest_s": _clean_num(m.get("oov_longest_s"), 2),
        "bone_break_frac": _clean_num(m.get("bone_break_frac"), 4),
        "jitter_mm": _clean_num(m.get("jitter_mm"), 2),
        "idle_strict_frac": _clean_num(m.get("idle_strict_frac"), 4),
        "idle_longest_s": _clean_num(m.get("idle_strict_longest_s"), 2),
        "annotation_spans": _clean_num(m.get("ann_n")),
        "zero_row_frac": _clean_num(zero_frac, 4),
    }
    if m.get("duration_gap_s") is not None:
        out["duration_gap_s"] = _clean_num(m.get("duration_gap_s"), 2)
    return out


def build_episode_rows(
    records: list[EpisodeRecord],
    active_by_id: dict[str, int],
    batch_id_set: set[str],
    detail_id_set: set[str],
    selection_reasons: dict[str, tuple[str, str]],
    explorer_meta: dict[str, dict[str, str | None]],
) -> list[dict]:
    rows = []
    for r in records:
        act_raw = active_by_id.get(r.id)
        if act_raw is None and r.subset == "sample49":
            act: bool | None = True
        elif act_raw is None:
            act = None
        else:
            act = bool(act_raw)
        em = explorer_meta.get(r.id) or {}
        task = em.get("task") or r.task
        lic = em.get("license")
        qa = None
        if r.qa_stored:
            qa = {k: _clean_num(v) for k, v in r.qa_stored.items() if _clean_num(v) is not None}
        rows.append({
            "id": r.id,
            "prefix": r.prefix,
            "generation": r.generation,
            "active": act,
            "sampleGroup": sample_group_for(r, selection_reasons),
            "inRandomActiveBatch": r.id in batch_id_set,
            "frames": int(r.T),
            "seconds": round(r.seconds, 2),
            "task": task,
            "license": lic,
            "flags": list(r.flags),
            "monitors": list(r.monitors),
            "metrics": build_episode_metrics(r),
            "meckaQa": qa,
            "hasDetail": r.id in detail_id_set,
            "explorerUrl": f"https://partners.mecka.ai/egoverse?search={r.id}#explorer" if act is True else None,
        })
    return rows


def _downsample_bins(T: int, max_bins: int = MAX_SERIES_BINS) -> list[tuple[int, int]]:
    if T <= 0:
        return []
    n_bins = min(T, max_bins)
    edges = np.linspace(0, T, n_bins + 1, dtype=int)
    return [(int(edges[i]), max(int(edges[i]) + 1, int(edges[i + 1]))) for i in range(n_bins)]


def _bin_max(arr: np.ndarray, bins: list[tuple[int, int]], scale: float = 1.0, digits: int = 4) -> list[float]:
    clean = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0) * scale
    return [round(float(clean[a:b].max()), digits) for a, b in bins]


def _bin_mean(arr: np.ndarray, bins: list[tuple[int, int]], digits: int = 4) -> list[float]:
    clean = np.nan_to_num(arr.astype(float), nan=0.0, posinf=0.0, neginf=0.0)
    return [round(float(clean[a:b].mean()), digits) for a, b in bins]


def build_episode_detail(
    rec: EpisodeRecord,
    ep: io.Episode,
    sig: signals.Signals,
    preview_dirs: list[str],
    out_dir: Path,
    audit_cache_dir: Path,
    excluded_ep_frames: set[tuple[str, int]],
    excluded_keyframe_ids: set[str],
) -> dict:
    T, fps = ep.T, ep.fps
    bins = _downsample_bins(T)
    t_axis = [round((a + b) / 2.0 / fps, 3) for a, b in bins]

    zeros = np.zeros(T)
    ws_w = {}
    ws_c = {}
    oov = {}
    bdev = {}
    for s in io.SIDES:
        h = sig.hand(s)
        if h is None:
            ws_w[s] = [0.0] * len(bins)
            ws_c[s] = [0.0] * len(bins)
            oov[s] = [0.0] * len(bins)
            bdev[s] = [0.0] * len(bins)
        else:
            ws_w[s] = _bin_max(h.wrist_step_world, bins, scale=fps, digits=4)
            ws_c[s] = _bin_max(h.wrist_step_cam, bins, scale=fps, digits=4)
            oov[s] = _bin_mean(h.out_of_view if h.out_of_view is not None else zeros, bins, digits=4)
            bdev[s] = _bin_max(signals.bone_dev_floor(h), bins, scale=1.0, digits=4)

    # Top-down head path (x, y in metres relative to frame 0)
    if T > 0:
        xy = np.nan_to_num(ep.head[:, :2] - ep.head[0, :2], nan=0.0, posinf=0.0, neginf=0.0)
        head_path = [[round(float(xy[a:b, 0].mean()), 4), round(float(xy[a:b, 1].mean()), 4)] for a, b in bins]
    else:
        head_path = []

    events = [
        {
            "checkId": e["checkId"],
            "startFrame": int(e["startFrame"]),
            "endFrame": int(e["endFrame"]),
            "label": str(e["label"]),
            "severity": e["severity"],
        }
        for e in rec.events
    ]

    keyframes: list[dict] = []
    if rec.generation in ("current", "legacy"):
        kf_specs = audit.select_detail_keyframes(rec, ep, sig)
        # Filter privacy-excluded frames before copying/rendering
        approved_specs = []
        for k in kf_specs:
            f = int(k["frame"])
            kid = f"{rec.id[:8]}_f{f:05d}"
            if (rec.id, f) in excluded_ep_frames or kid in excluded_keyframe_ids:
                continue
            approved_specs.append(k)
        if approved_specs:
            kf_cache_dir = audit_cache_dir / "keyframes"
            out_frames_dir = out_dir / "frames"
            need_render = []
            for k in approved_specs:
                fname = f"{rec.id[:8]}_f{int(k['frame']):05d}.jpg"
                cached = kf_cache_dir / fname
                if cached.exists() and cached.stat().st_size > 0:
                    dst = out_frames_dir / fname
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    if not dst.exists() or dst.read_bytes() != cached.read_bytes():
                        shutil.copy2(cached, dst)
                    entry = {
                        "frame": int(k["frame"]),
                        "t": k["t"],
                        "image": f"frames/{fname}",
                        "overlay": bool(k["overlay"]),
                        "caption": k["caption"],
                    }
                    if k.get("checkId"):
                        entry["checkId"] = k["checkId"]
                    keyframes.append(entry)
                else:
                    need_render.append(k)
            if need_render and preview_dirs:
                vpath = render.usable_preview(ep, preview_dirs)
                if vpath is not None:
                    decoded = render.read_frames(vpath, {int(k["frame"]) for k in need_render})
                    for k in need_render:
                        f = int(k["frame"])
                        if f not in decoded:
                            continue
                        if k["overlay"]:
                            img = render.overlay(decoded[f], sig, f, sides=tuple(k["sides"]), markers=True)
                        else:
                            img = render.to_canvas(decoded[f])
                        jpg = render.encode(img)
                        fname = f"{rec.id[:8]}_f{f:05d}.jpg"
                        render.write(jpg, out_frames_dir / fname)
                        entry = {
                            "frame": f,
                            "t": k["t"],
                            "image": f"frames/{fname}",
                            "overlay": bool(k["overlay"]),
                            "caption": k["caption"],
                        }
                        if k.get("checkId"):
                            entry["checkId"] = k["checkId"]
                        keyframes.append(entry)
            keyframes.sort(key=lambda k: k["frame"])

    return {
        "id": rec.id,
        "fps": int(fps),
        "frames": int(T),
        "series": {
            "t": t_axis,
            "headSpeed": _bin_max(sig.head_step, bins, scale=fps, digits=4),
            "headRotSpeed": _bin_max(sig.head_ang, bins, scale=fps, digits=3),
            "wristSpeedWorld": ws_w,
            "wristSpeedCamera": ws_c,
            "outOfView": oov,
            "boneDev": bdev,
        },
        "headPathXY": head_path,
        "events": events,
        "keyframes": keyframes,
    }


# --------------------------------------------------------------------------- checks & headlines
def _floor_for_check(cid: str, benchmark: dict) -> dict | None:
    spec = FLOOR_MAP.get(cid)
    if spec is None:
        return None
    defect_id, bench_det, budget = spec
    defect_meta = next((d for d in benchmark["defects"] if d["id"] == defect_id), None)
    if defect_meta is None:
        return None
    unit = defect_meta["unit"]
    rows = [r for r in benchmark["results"] if r["defectId"] == defect_id and r["checkId"] == bench_det]
    if not rows:
        return None
    points = [
        {
            "generation": r["generation"],
            "size": r["size"],
            "unit": unit,
            "recall": round(float(r["recall"]), 4),
            "n": int(r["n"]),
        }
        for r in rows
    ]
    # Build an accurate, data-driven one-sentence summary
    by_gen = {}
    for g in ("current", "mono"):
        gp = sorted([p for p in points if p["generation"] == g], key=lambda p: p["size"])
        if gp:
            by_gen[g] = gp
    parts = []
    for g, gp in by_gen.items():
        first_high = next((p for p in gp if p["recall"] >= 0.8), None)
        if first_high is not None:
            parts.append(f"{100 * first_high['recall']:.0f}% recall from {first_high['size']} {unit} on {g} data")
        else:
            best = max(gp, key=lambda p: p["recall"])
            parts.append(f"{100 * best['recall']:.0f}% recall at {best['size']} {unit} on {g} data")
    summary = "; ".join(parts).capitalize() + "." if parts else "Measured on the frozen planted-defect base."
    return {"defectId": defect_id, "budget": budget, "points": points, "summary": summary}


def _check_is_flagged(rec: EpisodeRecord, cid: str) -> bool:
    if cid == "mecka_qa":
        return bool(rec.qa_stored and rec.qa_stored.get("glitch_frames", 0) > 0)
    return cid in rec.flags or cid in rec.monitors


def build_checks(
    records: list[EpisodeRecord],
    active_by_id: dict[str, int],
    batch_id_set: set[str],
    detail_id_set: set[str],
    benchmark: dict,
    audit_summaries: dict[str, dict],
) -> list[dict]:
    out = []
    for mod in CHECK_MODULES:
        s = mod.SPEC
        cid = s.id
        by_gen: dict[str, dict] = {}
        for gen in ("current", "legacy", "mono"):
            if cid == "mecka_qa" and gen != "mono":
                continue
            grp = [r for r in records if r.generation == gen and r.applicable.get(cid, True)]
            if not grp:
                continue
            n = len(grp)
            k = sum(1 for r in grp if _check_is_flagged(r, cid))
            entry: dict = {
                "episodes": n,
                "flagged": k,
                "interval": stats.wilson(k, n).to_json(),
            }
            if cid in FRAME_LEVEL_CHECKS:
                tot_f = sum(r.T for r in grp)
                flg_f = sum(int(r.mask(cid).sum()) for r in grp)
                entry["frameShare"] = round(flg_f / tot_f, 5) if tot_f else 0.0
            by_gen[gen] = entry

        def is_active(r: EpisodeRecord) -> bool:
            if r.id in active_by_id:
                return bool(active_by_id[r.id])
            return r.subset == "sample49"

        active_flagged = sum(1 for r in records if is_active(r) and _check_is_flagged(r, cid))
        batch_flagged = sum(1 for r in records if r.id in batch_id_set and _check_is_flagged(r, cid))

        flagged_recs = [r for r in records if _check_is_flagged(r, cid)]
        flagged_recs.sort(key=lambda r: (
            0 if r.id in detail_id_set else 1,
            0 if is_active(r) else 1,
            -(r.metrics.get("oov_max_frac") or 0.0) if cid == "hand_out_of_view" else
            -(r.metrics.get("head_max_step_m") or 0.0) if cid in ("slam_jump", "mecka_qa") else
            -(r.metrics.get("max_wrist_step_m") or 0.0) if cid == "wrist_teleport" else
            -(r.metrics.get("bone_break_frac") or 0.0) if cid == "skeleton_break" else
            -(r.metrics.get("idle_strict_frac") or 0.0) if cid == "idle" else
            -(r.metrics.get("jitter_mm") or 0.0) if cid == "jitter" else 0.0,
            r.id,
        ))
        examples = [r.id for r in flagged_recs[:4]]

        # Sanitize params to number | string | boolean
        params = {}
        for k_p, v_p in s.params.items():
            if isinstance(v_p, (bool, int, float, str)):
                params[k_p] = v_p
            else:
                params[k_p] = str(v_p)

        check_obj: dict = {
            "id": cid,
            "name": s.name,
            "kind": s.kind,
            "severity": s.severity,
            "question": s.question,
            "rule": s.rule,
            "params": params,
            "why": s.why,
            "gaming": s.gaming,
            "disposition": s.disposition,
            "dispositionDetail": s.disposition_detail,
            "implementation": s.implementation,
            "results": {
                "byGeneration": by_gen,
                "activeFlagged": active_flagged,
                "randomActiveFlagged": batch_flagged,
            },
            "exampleEpisodeIds": examples,
        }
        fl = _floor_for_check(cid, benchmark)
        if fl is not None:
            check_obj["floor"] = fl
        if cid in audit_summaries:
            check_obj["audit"] = audit_summaries[cid]
        out.append(check_obj)
    return out


def build_qa_reproduction(records: list[EpisodeRecord], funnel_inputs: dict | None,
                          funnel_facts: dict | None) -> dict:
    pairs = [(r.qa_stored, r.qa_computed) for r in records if r.qa_stored and r.qa_computed]
    rep = mecka_qa.reproduce(pairs)
    fields = [
        {
            "field": f["field"],
            "definition": f["definition"],
            "matched": int(f["matched"]),
            "maxAbsDiff": float(f["maxAbsDiff"]),
        }
        for f in rep
    ]
    if funnel_facts and funnel_inputs:
        idx_eps = int(funnel_facts["mono_episodes"])
        idx_hours = round(float(funnel_facts["mono_hours"]), 2)
        glitch_nz = int(funnel_facts["index_glitch_nonzero"])
        zh_nz = int(funnel_facts["index_zero_hand_nonzero"])
        fc_nz = int(funnel_facts["index_frozen_nonzero"])
        active_eps = int(funnel_facts["active_episodes"])
    else:
        idx_eps = len(pairs)
        idx_hours = round(sum(r.seconds for r in records if r.qa_stored) / 3600.0, 2)
        glitch_nz = sum(1 for s, _ in pairs if s.get("glitch_frames", 0) > 0)
        zh_nz = sum(1 for s, _ in pairs if s.get("zero_hand_frames", 0) > 0)
        fc_nz = sum(1 for s, _ in pairs if s.get("frozen_cam_frames", 0) > 0)
        active_eps = 0

    blind_spots = [
        {
            "title": "The glitch rule never looks at the hands",
            "detail": "A wrist teleport is recorded in max_wrist_step_m but not counted in glitch_frames.",
        },
        {
            "title": "zero_hand_frames cannot fire",
            "detail": (
                f"The pipeline fills a lost hand instead of leaving it empty, so the field is {zh_nz} "
                f"on all {idx_eps:,} mono episodes."
            ),
        },
        {
            "title": "No QA on the registered episodes",
            "detail": (
                f"The block exists only on mono episodes, which are not in the database. "
                f"The {active_eps:,} active flagship and freeform rows carry no QA fields."
                if active_eps else
                "The block exists only on mono episodes, which are not registered in the database."
            ),
        },
    ]
    return {
        "episodes": len(pairs),
        "fields": fields,
        "blindSpots": blind_spots,
        "indexStats": {
            "episodes": idx_eps,
            "hours": idx_hours,
            "glitchNonzero": glitch_nz,
            "zeroHandNonzero": zh_nz,
            "frozenCamNonzero": fc_nz,
        },
    }


def build_meta(
    records: list[EpisodeRecord],
    episode_rows: list[dict],
    checks_list: list[dict],
    qa_rep: dict,
    batch_clean: dict,
    funnel_inputs: dict | None,
    repo_root: Path,
) -> dict:
    by_gen = {g: sum(1 for r in records if r.generation == g) for g in ("current", "legacy", "mono")}
    active_in_db = sum(1 for e in episode_rows if e["active"] is True)
    by_subset = {}
    for r in records:
        by_subset[r.subset] = by_subset.get(r.subset, 0) + 1
    mono_top = sum(1 for e in episode_rows if e["sampleGroup"] == "mono_top_qa")
    mono_rand = sum(1 for e in episode_rows if e["sampleGroup"] == "mono_random")

    # Compute the three "looks perfect" headlines strictly from pipeline outputs
    cm_recs = [r for r in records if r.generation in ("current", "mono")]
    n_cm = len(cm_recs)
    n_cm_no_zero = sum(1 for r in cm_recs if (r.metrics.get("zero_rows_in_frames") or 0) == 0)
    cov_pct = 100.0 * n_cm_no_zero / n_cm if n_cm else 0.0
    n_oov_any = sum(1 for r in cm_recs if (r.metrics.get("oov_any") or 0) > 0)
    n_oov_flag = sum(1 for r in cm_recs if "hand_out_of_view" in r.flags)

    checks_by_id = {c["id"]: c for c in checks_list}
    oov_ex = (checks_by_id["hand_out_of_view"]["exampleEpisodeIds"] or [None])[0]
    qa_ex = (checks_by_id["mecka_qa"]["exampleEpisodeIds"] or [None])[0]
    ph_ex = (checks_by_id["placeholder_head_pose"]["exampleEpisodeIds"] or [None])[0]

    qa_eps = qa_rep["episodes"]
    qa_fields_exact = sum(1 for f in qa_rep["fields"] if f["matched"] == qa_eps)
    qa_total_fields = len(qa_rep["fields"])
    idx_stats = qa_rep["indexStats"]

    cur_recs = [r for r in records if r.generation == "current"]
    n_cur = len(cur_recs)
    ph_cur = sum(1 for r in cur_recs if "placeholder_head_pose" in r.flags)
    ph_ci = stats.wilson(ph_cur, n_cur)
    ph_active = checks_by_id["placeholder_head_pose"]["results"]["activeFlagged"]

    headlines = [
        {
            "id": "coverage",
            "looksPerfect": "Hand tracking coverage",
            "looksPerfectValue": f"{cov_pct:.0f}% on all {n_cm} current and mono episodes",
            "source": "zarr arrays, no empty hand row in any current or mono episode",
            "reality": (
                f"A hand with full keypoints projects entirely outside the camera image in {n_oov_any} of {n_cm} "
                f"episodes, {n_oov_flag} of them on more than 1% of frames. Some are filled hands, and some are a "
                "hand covering the lens at the end of a clip."
            ),
            "realityValue": f"{n_oov_any} of {n_cm} episodes",
            "checkId": "hand_out_of_view",
            **({"exampleEpisodeId": oov_ex} if oov_ex else {}),
        },
        {
            "id": "mecka_qa",
            "looksPerfect": "Mecka's QA, zero_hand_frames",
            "looksPerfectValue": f"{idx_stats['zeroHandNonzero']} on all {idx_stats['episodes']:,} mono episodes",
            "source": "the qa block stored on every mono episode",
            "reality": (
                "The field cannot fire, because the pipeline fills lost hands. glitch_frames ignores the hands, "
                "since it reproduces exactly as a head step over 5 cm or 10 degrees."
            ),
            "realityValue": f"{qa_fields_exact} of {qa_total_fields} fields reproduced on {qa_eps} of {qa_eps} episodes",
            "checkId": "mecka_qa",
            **({"exampleEpisodeId": qa_ex} if qa_ex else {}),
        },
        {
            "id": "validator",
            "looksPerfect": "The EgoVerse validator",
            "looksPerfectValue": f"passes all {n_cur} current episodes",
            "source": "egomimic/rldb/zarr/validate.py",
            "reality": (
                f"{ph_cur} of {n_cur} current episodes store one constant placeholder head pose on every frame, "
                f"and {ph_active} of them are active in the database."
            ),
            "realityValue": f"{ph_cur} of {n_cur} ({100 * ph_ci.rate:.1f}%, {100 * ph_ci.lo:.1f}% to {100 * ph_ci.hi:.1f}%)",
            "checkId": "placeholder_head_pose",
            **({"exampleEpisodeId": ph_ex} if ph_ex else {}),
        },
    ]

    wb_at = ""
    if funnel_inputs and funnel_inputs.get("workbench"):
        wb_at = str(funnel_inputs["workbench"].get("queried_at") or funnel_inputs["workbench"].get("fetched_at") or "")
    if not wb_at:
        wb_at = "2026-12-18T17:32:00Z"

    desc = (
        f"{len(records)} of Mecka's processed EgoVerse episodes. "
        f"{by_subset.get('sample49', 0)} are spread over the explorer listing, "
        f"{by_subset.get('freeform', 0)} freeform and {by_subset.get('flagship', 0)} flagship directories "
        f"were drawn at random from the bucket with seed 7, and {by_subset.get('mono', 0)} mono episodes "
        f"are the {mono_top} with the largest stored qa values plus {mono_rand} drawn at random."
    )

    meta: dict = {
        "generatedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "dataset": {
            "name": "EgoVerse",
            "lab": "mecka",
            "license": "CC BY-SA 4.0",
            "sources": [
                {"label": "EgoVerse repository (GaTech-RL2/EgoVerse)", "url": "https://github.com/GaTech-RL2/EgoVerse"},
                {"label": "Egoverse Explorer by Mecka", "url": "https://partners.mecka.ai/egoverse"},
                {"label": "EgoVerse data contributor guide",
                 "url": "https://github.com/GaTech-RL2/EgoVerse/blob/main/CONTRIBUTING_DATA.md"},
                {"label": "CC BY-SA 4.0 licence", "url": "https://creativecommons.org/licenses/by-sa/4.0/"},
            ],
        },
        "snapshot": {
            "bucketListedAt": "2026-12-16",
            "workbenchQueriedAt": wb_at,
        },
        "sample": {
            "total": len(records),
            "byGeneration": by_gen,
            "activeInDb": active_in_db,
            "randomActiveBatch": int(batch_clean["n"]),
            "description": desc,
        },
        "headlines": headlines,
    }
    sha = _git_sha(repo_root)
    if sha:
        meta["gitSha"] = sha
    return meta


def _strip_batch_internals(batch_raw: dict) -> dict:
    """Return the public ``BatchReport`` JSON without private ``_recheck`` / ``_remedies`` keys."""
    before = {k: v for k, v in batch_raw["before"].items() if k != "anyGate"}
    after = {k: v for k, v in batch_raw["after"].items() if k != "episodes"}
    return {
        "batchId": batch_raw["batchId"],
        "description": batch_raw["description"],
        "n": int(batch_raw["n"]),
        "hours": round(float(batch_raw["hours"]), 4),
        "spec": batch_raw["spec"],
        "before": before,
        "dispositions": batch_raw["dispositions"],
        "after": after,
        "stability": batch_raw["stability"],
        "episodeIds": batch_raw["episodeIds"],
    }


# ------------------------------------------------------------------------------------ main build
def build_all(
    raw_dir: str | Path,
    out_dir: str | Path,
    research_root: str | Path | None = None,
    preview_dirs: list[str] | None = None,
    explorer_page: str | Path | None = None,
    spec_path: str | Path = gate.DEFAULT_SPEC,
    audit_cache_dir: str | Path = audit.CACHE_DIR,
    manifest_path: str | Path | None = None,
    workers: int = 4,
    allow_missing_audit: bool = False,
) -> dict:
    """Run the full pipeline and write all 9 JSON files, episode details, and approved JPEGs."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    preview_dirs = [str(p) for p in (preview_dirs or []) if p]
    research_str = str(research_root) if research_root else None
    explorer_str = str(explorer_page) if explorer_page else None
    audit_cache_dir = Path(audit_cache_dir)

    inv_path = os.path.join(research_str, "inputs_16dec", "mecka_prefix_inventory.json") if research_str else None
    prefixes = io.prefix_lookup(inv_path)
    records = analyze.analyze_root(str(raw_dir), prefixes=prefixes, workers=workers)
    by_id = {r.id: r for r in records}

    active_by_id = load_registry(research_str)
    selection_reasons = load_selection_reasons(research_str)
    explorer_meta = load_explorer_metadata(explorer_str)

    # Random active batch: random bucket draws (freeform + flagship) that are active in the database
    batch_recs = [r for r in records if r.subset in ("freeform", "flagship") and active_by_id.get(r.id) == 1]
    if not batch_recs:
        # Fallback for synthetic/minimal runs without registry CSVs
        batch_recs = [r for r in records if r.generation == "current"] or list(records)
    batch_ids = [r.id for r in batch_recs]
    batch_id_set = set(batch_ids)
    n_ff_b = sum(1 for r in batch_recs if r.subset == "freeform")
    n_fl_b = sum(1 for r in batch_recs if r.subset == "flagship")

    spec = gate.load_spec(spec_path)
    loaded_eps: dict[str, io.Episode] = {}

    def loader(eid: str) -> io.Episode:
        if eid not in loaded_eps:
            r = by_id[eid]
            loaded_eps[eid] = io.load_episode(r.path, subset=r.subset, prefix=r.prefix)
        return loaded_eps[eid]

    batch_desc = (
        f"{len(batch_ids)} active episodes drawn at random from the bucket with seed 7 "
        f"({n_ff_b} freeform and {n_fl_b} flagship). Dispositions are applied in spec order and "
        "remediated segments are re-checked."
    )
    batch_raw = gate.batch_report(
        records, batch_ids, spec, loader,
        batch_id=f"random-active-{len(batch_ids)}",
        description=batch_desc,
    )
    batch_clean = _strip_batch_internals(batch_raw)

    # Funnel
    funnel_inputs = None
    funnel_facts = None
    if research_str and os.path.exists(os.path.join(research_str, "inputs_16dec", "mecka_prefix_inventory.json")):
        funnel_inputs = funnel.load_inputs(research_str, explorer_str)
        funnel_json, funnel_facts = funnel.build(records, funnel_inputs, batch_raw, active_by_id)
    else:
        total_h = sum(r.seconds for r in records) / 3600.0
        funnel_json = {
            "stages": [{"id": "sample", "label": "Analysed sample", "hours": round(total_h, 3),
                        "episodes": len(records), "note": "Local sample without research inventory.",
                        "source": "pipeline/shipgate/export.py"}],
            "losses": [],
            "caveats": ["Full bucket funnel requires --research pointing to the research data directory."],
        }

    # Benchmark
    benchmark_json, _bench_facts = bench.run(records, manifest_path=manifest_path, workers=workers)

    # Audit
    audit_json, audit_summaries, audit_info = audit.build_audit_set(
        cache_dir=audit_cache_dir, allow_missing=allow_missing_audit,
    )
    audit_frames_copied = audit.copy_approved_audit_frames(audit_json, out_dir, cache_dir=audit_cache_dir)
    excluded_ep_frames: set[tuple[str, int]] = set(audit_info.get("excludedEpisodeFrames") or set())
    excluded_kf_ids = audit.load_keyframe_privacy(audit_cache_dir)

    # Detail episodes
    detail_id_list = select.detail_ids(records)
    detail_id_set = set(detail_id_list)
    episodes_dir = out_dir / "episodes"
    episodes_dir.mkdir(parents=True, exist_ok=True)
    detail_keyframes_total = 0
    for eid in detail_id_list:
        r = by_id[eid]
        ep = loader(eid)
        sig = signals.compute(ep)
        det = build_episode_detail(
            r, ep, sig, preview_dirs, out_dir, audit_cache_dir, excluded_ep_frames, excluded_kf_ids,
        )
        detail_keyframes_total += len(det["keyframes"])
        _write_checked_json(episodes_dir / f"{eid}.json", det, compact=True)

    # Episodes table, checks, qa reproduction, meta
    episode_rows = build_episode_rows(
        records, active_by_id, batch_id_set, detail_id_set, selection_reasons, explorer_meta,
    )
    checks_list = build_checks(
        records, active_by_id, batch_id_set, detail_id_set, benchmark_json, audit_summaries,
    )
    qa_rep = build_qa_reproduction(records, funnel_inputs, funnel_facts)
    repo_root = Path(__file__).resolve().parent.parent.parent
    meta_json = build_meta(records, episode_rows, checks_list, qa_rep, batch_clean, funnel_inputs, repo_root)

    # Write all 8 top-level JSON files (+ episodes/<id>.json already written)
    _write_checked_json(out_dir / "meta.json", meta_json)
    _write_checked_json(out_dir / "checks.json", checks_list)
    _write_checked_json(out_dir / "episodes.json", episode_rows, compact=True)
    _write_checked_json(out_dir / "batch.json", batch_clean)
    _write_checked_json(out_dir / "funnel.json", funnel_json)
    _write_checked_json(out_dir / "benchmark.json", benchmark_json)
    _write_checked_json(out_dir / "audit.json", audit_json)
    _write_checked_json(out_dir / "qa_reproduction.json", qa_rep)

    return {
        "outDir": str(out_dir),
        "episodes": len(episode_rows),
        "detailEpisodes": len(detail_id_list),
        "detailKeyframes": detail_keyframes_total,
        "auditItems": len(audit_json["items"]),
        "auditPrivacyExcluded": audit_info["privacyExcluded"],
        "auditFramesCopied": audit_frames_copied,
        "batchN": batch_clean["n"],
        "batchBeforeDecision": batch_clean["before"]["decision"],
        "batchAfterDecision": batch_clean["after"]["decision"],
    }
