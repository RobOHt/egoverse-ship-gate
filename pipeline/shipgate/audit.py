"""Blinded multimodal audit preparation, cache validation, privacy filtering, and summary statistics.

For each of the four gate checks in ``select.AUDIT_CHECKS``, this module deterministically selects up to
30 flagged episodes and up to 15 unflagged control episodes from the current generation that have a
frame-accurate preview MP4, renders the relevant 640x360 JPEG frames into ``pipeline/audit_cache/frames/``,
and writes two differently shuffled blinded manifests (Pass A and Pass B) that omit ``kind``,
``episodeId``, ``frame``, ``side``, and ``defectOptions``.

Reviewer label caches (``labels_gemini-4-neon-a.json`` and ``labels_gemini-4-neon-b.json``) are keyed by
``sha256(reviewer + prompt + image_sha256s)``. Any item where either reviewer sets ``privacy_ok: false``
is excluded from the published ``audit.json`` and its frames are never copied to the web output directory.
"""
from __future__ import annotations

import hashlib
import json
import math
import shutil
from pathlib import Path

import numpy as np

from . import geometry as geo
from . import render, select, signals, stats
from .analyze import EpisodeRecord
from .io import SIDES, Episode, load_episode

CACHE_DIR = Path(__file__).resolve().parent.parent / "audit_cache"
MAX_FLAGGED = 30
MAX_CONTROLS = 15
SHUFFLE_SEED_A = 20261218
SHUFFLE_SEED_B = 20261219
KAPPA_BOOTSTRAP_REPS = 1000
KAPPA_BOOTSTRAP_SEED = 7

REVIEWERS = [
    {
        "id": "gemini-4-neon-a",
        "label": "Gemini 4 Neon, pass A",
        "kind": "model",
        "model": "gemini-4-neon",
        "note": (
            "Independent blinded multimodal pass that saw only the rendered frames and rubric question, "
            "never whether an item was flagged or which episode it came from. Cached on disk by the hash "
            "of reviewer, prompt, and image bytes."
        ),
    },
    {
        "id": "gemini-4-neon-b",
        "label": "Gemini 4 Neon, pass B",
        "kind": "model",
        "model": "gemini-4-neon",
        "note": (
            "Second independent blinded multimodal pass in a fresh session on a differently ordered queue. "
            "Measures test-retest rubric stability on the same base model, which is an upper bound on "
            "cross-model or human agreement. Visitors can relabel any item live."
        ),
    },
]

RUBRIC = [
    {
        "checkId": "hand_out_of_view",
        "question": "Is the left or right hand visible in this frame?",
        "guidance": (
            "The projected skeleton of the hand in question is drawn where it lands, with a marker at the "
            "image edge when it falls outside. Judge the image, not the skeleton. A hand pressed against "
            "the lens counts as covering the lens."
        ),
    },
    {
        "checkId": "placeholder_head_pose",
        "question": "Did the camera move between these frames?",
        "guidance": (
            "The two frames are one second apart. Compare the background, not the hands. A shift of a few "
            "pixels in the background counts as slight movement."
        ),
    },
    {
        "checkId": "slam_jump",
        "question": (
            "Is the view change consistent with the camera moving more than 30 cm, or turning more than "
            "30 degrees, in 1/30 s?"
        ),
        "guidance": (
            "The frames are consecutive, 1/30 s apart. A real move of more than 30 cm or a turn of more "
            "than 30 degrees in one frame would change most of the view."
        ),
    },
    {
        "checkId": "skeleton_break",
        "question": "Does the drawn skeleton follow the hand?",
        "guidance": (
            "Look at each finger. Partly means one finger or the palm is clearly off while the rest "
            "follows the hand."
        ),
    },
]

RUBRIC_BY_CHECK = {r["checkId"]: r for r in RUBRIC}

CHECK_OPTIONS = {
    "hand_out_of_view": ["Fully visible", "Partly visible", "Not visible", "Hand covering the lens"],
    "placeholder_head_pose": ["Yes, clearly", "Yes, slightly", "No"],
    "slam_jump": ["Yes", "No", "Cannot tell"],
    "skeleton_break": ["Yes", "Partly", "No"],
}

DESIGN_TEXT = (
    "For each gate check, up to 30 flagged episodes and up to 15 unflagged control episodes from the "
    "current generation with frame-accurate preview video were drawn deterministically. Items were "
    "shuffled into independent orderings for two blinded multimodal passes that saw only the rendered "
    "frames and the rubric question, never whether an item was flagged or which episode it came from. "
    "An item counts as a confirmed defect when both passes choose a defect answer. Any frame flagged by "
    "the privacy screen is excluded from publication."
)


def defect_options_for(check_id: str, kind: str) -> list[str]:
    """Answer options that signify a real defect for the given check and item kind.

    For ``hand_out_of_view`` and ``skeleton_break`` the defect options are identical for flagged and
    control items. For ``placeholder_head_pose`` (flagged = constant stored head pose, control = moving
    stored head pose) and ``slam_jump`` (flagged = large stored head jump, control = smooth stored head
    pose), a defect is a mismatch between the video and the stored pose.
    """
    if check_id == "hand_out_of_view":
        return ["Not visible", "Hand covering the lens"]
    if check_id == "skeleton_break":
        return ["Partly", "No"]
    if check_id == "placeholder_head_pose":
        return ["Yes, clearly", "Yes, slightly"] if kind == "flagged" else ["No"]
    if check_id == "slam_jump":
        return ["No"] if kind == "flagged" else ["Yes"]
    raise ValueError(f"Unknown audit check: {check_id}")


def item_question(check_id: str, side: str | None) -> str:
    if check_id == "hand_out_of_view" and side in SIDES:
        return f"Is the {side} hand visible in this frame?"
    return RUBRIC_BY_CHECK[check_id]["question"]


def cache_key(reviewer: str, question: str, guidance: str, options: list[str], image_sha256s: list[str]) -> str:
    payload = {
        "reviewer": reviewer,
        "question": question,
        "guidance": guidance,
        "options": options,
        "images": image_sha256s,
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def pick_audit_frame(rec: EpisodeRecord, ep: Episode, sig: signals.Signals, check_id: str,
                     kind: str) -> tuple[int, str | None] | None:
    """Choose the representative frame (and hand side when applicable) for an audit item."""
    T = ep.T
    fps = ep.fps
    if T < 2:
        return None
    rng = select.ep_rng(ep.id, f"audit:{check_id}:{kind}")

    if check_id == "hand_out_of_view":
        if kind == "flagged":
            det = rec.details.get("hand_out_of_view") or {}
            side = det.get("worst_side")
            sides_info = det.get("sides") or {}
            if side not in SIDES:
                side = max(SIDES, key=lambda s: (sides_info.get(s) or {}).get("frac", 0.0))
            h = sig.hand(side)
            if h is None or h.out_of_view is None or not h.out_of_view.any():
                return None
            rs = sorted(geo.runs(h.out_of_view), key=lambda r: (-r[1], r[0]))
            s, n = rs[0]
            return int(s + n // 2), side
        order = list(SIDES)
        if rng.random() < 0.5:
            order.reverse()
        lo, hi = int(0.1 * T), max(int(0.1 * T) + 1, int(0.9 * T))
        for side in order:
            h = sig.hand(side)
            if h is None or h.out_of_view is None:
                continue
            ok = h.present & ~h.out_of_view
            cands = np.flatnonzero(ok[lo:hi]) + lo
            if len(cands) == 0:
                cands = np.flatnonzero(ok)
            if len(cands) > 0:
                return int(cands[int(rng.integers(0, len(cands)))]), side
        return None

    if check_id == "placeholder_head_pose":
        if T < fps + 2:
            return None
        if kind == "flagged":
            f = max(0, min(T - fps - 1, T // 2 - fps // 2))
            return int(f), None
        lo = min(int(0.15 * T), T - fps - 1)
        hi = max(lo + 1, min(int(0.85 * T) - fps, T - fps))
        return int(rng.integers(lo, hi)), None

    if check_id == "slam_jump":
        if kind == "flagged":
            det = rec.details.get("slam_jump") or {}
            conf = det.get("confirmed") or []
            valid = [c for c in conf if int(c["frame"]) >= 1]
            if not valid:
                return None
            worst = max(valid, key=lambda c: (float(c.get("head_step_m", 0.0)), float(c.get("head_rot_deg", 0.0))))
            return int(worst["frame"]), None
        lo = max(1, int(0.15 * T))
        hi = max(lo + 1, min(T, int(0.85 * T)))
        mask = rec.mask("slam_jump")
        cands = [t for t in range(lo, hi) if not mask[t]]
        if not cands:
            cands = [t for t in range(1, T) if not mask[t]]
        if not cands:
            return None
        return int(cands[int(rng.integers(0, len(cands)))]), None

    if check_id == "skeleton_break":
        if kind == "flagged":
            best = None  # (in_view_flag, dev_score, frame, side)
            for side in SIDES:
                h = sig.hand(side)
                if h is None or not h.present.any():
                    continue
                m = signals.bone_break_mask(h)
                if not m.any():
                    continue
                sc = signals.bone_dev_floor(h)
                in_view = ~h.out_of_view if h.out_of_view is not None else np.ones(T, bool)
                pref = m & in_view
                idx_pool = np.flatnonzero(pref) if pref.any() else np.flatnonzero(m)
                t = int(idx_pool[int(np.argmax(sc[idx_pool]))])
                cand = (1 if pref.any() else 0, float(sc[t]), t, side)
                if best is None or cand > best:
                    best = cand
            if best is None:
                return None
            return best[2], best[3]
        order = list(SIDES)
        if rng.random() < 0.5:
            order.reverse()
        lo, hi = int(0.1 * T), max(int(0.1 * T) + 1, int(0.9 * T))
        for side in order:
            h = sig.hand(side)
            if h is None or not h.present.any():
                continue
            ok = h.present & ~signals.bone_break_mask(h)
            if h.out_of_view is not None:
                ok = ok & ~h.out_of_view
            cands = np.flatnonzero(ok[lo:hi]) + lo
            if len(cands) == 0:
                cands = np.flatnonzero(ok)
            if len(cands) > 0:
                return int(cands[int(rng.integers(0, len(cands)))]), side
        return None

    raise ValueError(f"Unknown audit check: {check_id}")


def select_detail_keyframes(rec: EpisodeRecord, ep: Episode, sig: signals.Signals) -> list[dict]:
    """Deterministic keyframes for EpisodeDetail (shared by ``audit prepare`` and ``export``)."""
    T, fps = ep.T, ep.fps
    if T < 1:
        return []
    specs: list[dict] = []
    seen_frames: set[int] = set()

    def add(frame: int, overlay_on: bool, caption: str, check_id: str | None = None,
            sides: tuple[str, ...] = SIDES) -> None:
        f = max(0, min(T - 1, int(frame)))
        if f in seen_frames:
            return
        seen_frames.add(f)
        specs.append({
            "frame": f,
            "t": round(f / fps, 2),
            "overlay": overlay_on,
            "sides": list(sides),
            "caption": caption,
            "checkId": check_id,
        })

    if "slam_jump" in rec.flags:
        det = rec.details.get("slam_jump") or {}
        conf = det.get("confirmed") or []
        if conf:
            w = max(conf, key=lambda c: (float(c.get("head_step_m", 0.0)), float(c.get("head_rot_deg", 0.0))))
            t = int(w["frame"])
            if t >= 1:
                add(t - 1, False, "Frame immediately before the confirmed SLAM head jump.", "slam_jump")
            add(t, False,
                f"Frame of the SLAM jump (head step {w['head_step_m']:.2f} m, rotation {w['head_rot_deg']:.1f} degrees).",
                "slam_jump")

    if "hand_out_of_view" in rec.flags:
        picked = pick_audit_frame(rec, ep, sig, "hand_out_of_view", "flagged")
        if picked is not None:
            f, side = picked
            add(f, True, f"Projected {side} hand falls outside the 640x360 image with full keypoints.",
                "hand_out_of_view", sides=(side,))

    if "skeleton_break" in rec.flags:
        picked = pick_audit_frame(rec, ep, sig, "skeleton_break", "flagged")
        if picked is not None:
            f, side = picked
            add(f, True, f"Projected {side} hand skeleton at its worst bone length deviation.",
                "skeleton_break", sides=(side,))

    if "wrist_teleport" in rec.flags:
        ev = next((e for e in rec.events if e["checkId"] == "wrist_teleport" and e.get("frame") is not None), None)
        if ev is not None:
            side = ev.get("side")
            sides = (side,) if side in SIDES else SIDES
            add(int(ev["frame"]), True, ev["label"] + ".", "wrist_teleport", sides=sides)

    if "placeholder_head_pose" in rec.flags:
        f = max(0, min(T - fps - 1, T // 2 - fps // 2)) if T >= fps + 2 else T // 2
        add(f, False, "Mid-episode frame on an episode with a constant stored head pose.", "placeholder_head_pose")
        if f + fps < T:
            add(f + fps, False, "One second later, showing whether the camera view moved while head pose stayed constant.",
                "placeholder_head_pose")

    if "zero_rows" in rec.flags and not specs:
        ev = next((e for e in rec.events if e["checkId"] == "zero_rows" and e.get("frame") is not None), None)
        if ev is not None:
            add(int(ev["frame"]), True, ev["label"] + ".", "zero_rows")

    if not specs:
        add(T // 2, True, "Mid-episode frame with projected hand skeletons.", None)

    return specs[:4]


def _render_audit_item_images(item_id: str, check_id: str, frame: int, side: str | None, ep: Episode,
                              sig: signals.Signals, video_path: str, frames_dir: Path) -> tuple[list[str], list[str]]:
    if check_id in ("hand_out_of_view", "skeleton_break"):
        raw = render.read_frames(video_path, {frame})
        if frame not in raw:
            raise RuntimeError(f"Could not decode frame {frame} from {video_path}")
        sides = (side,) if side in SIDES else SIDES
        img = render.overlay(raw[frame], sig, frame, sides=sides, markers=True)
        jpg = render.encode(img)
        rel = f"frames/audit_{item_id}.jpg"
        render.write(jpg, frames_dir / f"audit_{item_id}.jpg")
        return [rel], [render.sha(jpg)]

    if check_id == "placeholder_head_pose":
        f_b = min(ep.T - 1, frame + ep.fps)
        raw = render.read_frames(video_path, {frame, f_b})
        if frame not in raw or f_b not in raw:
            raise RuntimeError(f"Could not decode frames ({frame}, {f_b}) from {video_path}")
        jpg_a = render.encode(render.to_canvas(raw[frame]))
        jpg_b = render.encode(render.to_canvas(raw[f_b]))
        rel_a = f"frames/audit_{item_id}_a.jpg"
        rel_b = f"frames/audit_{item_id}_b.jpg"
        render.write(jpg_a, frames_dir / f"audit_{item_id}_a.jpg")
        render.write(jpg_b, frames_dir / f"audit_{item_id}_b.jpg")
        return [rel_a, rel_b], [render.sha(jpg_a), render.sha(jpg_b)]

    if check_id == "slam_jump":
        f_a = max(0, frame - 1)
        raw = render.read_frames(video_path, {f_a, frame})
        if f_a not in raw or frame not in raw:
            raise RuntimeError(f"Could not decode frames ({f_a}, {frame}) from {video_path}")
        jpg_a = render.encode(render.to_canvas(raw[f_a]))
        jpg_b = render.encode(render.to_canvas(raw[frame]))
        rel_a = f"frames/audit_{item_id}_a.jpg"
        rel_b = f"frames/audit_{item_id}_b.jpg"
        render.write(jpg_a, frames_dir / f"audit_{item_id}_a.jpg")
        render.write(jpg_b, frames_dir / f"audit_{item_id}_b.jpg")
        return [rel_a, rel_b], [render.sha(jpg_a), render.sha(jpg_b)]

    raise ValueError(f"Unknown audit check: {check_id}")


def _write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=1, ensure_ascii=True, allow_nan=False) + "\n", encoding="utf-8")


def _blind_entry(item: dict) -> dict:
    """Strictly blinded view of an audit item: NO kind, episodeId, frame, side, or defectOptions."""
    return {
        "id": item["id"],
        "checkId": item["checkId"],
        "images": list(item["images"]),
        "question": item["question"],
        "options": list(item["options"]),
        "guidance": item["guidance"],
    }


def prepare(records: list[EpisodeRecord], preview_dirs: list[str],
            cache_dir: str | Path = CACHE_DIR) -> dict:
    """Select audit items, render audit JPEGs and detail keyframes, and write blinded manifests."""
    cache_dir = Path(cache_dir)
    frames_dir = cache_dir / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    by_id = {r.id: r for r in records}

    # Cache loaded episodes, signals, and usable preview paths across checks and keyframes
    ep_cache: dict[str, tuple[Episode, signals.Signals, str | None]] = {}

    def get_ep(eid: str) -> tuple[Episode, signals.Signals, str | None]:
        if eid not in ep_cache:
            r = by_id[eid]
            ep = load_episode(r.path, subset=r.subset, prefix=r.prefix)
            vpath = render.usable_preview(ep, preview_dirs)
            sig = signals.compute(ep) if vpath is not None else None
            ep_cache[eid] = (ep, sig, vpath)
        return ep_cache[eid]

    internal_items: list[dict] = []
    counts_by_check: dict[str, dict[str, int]] = {}
    seq = 0

    for check_id in select.AUDIT_CHECKS:
        flagged_added = 0
        control_added = 0
        for kind, pool, limit in (
            ("flagged", select.flagged_pool(records, check_id), MAX_FLAGGED),
            ("control", select.control_pool(records, check_id), MAX_CONTROLS),
        ):
            for eid in pool:
                if (flagged_added if kind == "flagged" else control_added) >= limit:
                    break
                ep, sig, vpath = get_ep(eid)
                if vpath is None or sig is None:
                    continue
                picked = pick_audit_frame(by_id[eid], ep, sig, check_id, kind)
                if picked is None:
                    continue
                frame, side = picked
                seq += 1
                item_id = f"a{seq:03d}"
                images, shas = _render_audit_item_images(item_id, check_id, frame, side, ep, sig, vpath, frames_dir)
                q = item_question(check_id, side)
                opts = list(CHECK_OPTIONS[check_id])
                guid = RUBRIC_BY_CHECK[check_id]["guidance"]
                item = {
                    "id": item_id,
                    "checkId": check_id,
                    "episodeId": eid,
                    "frame": int(frame),
                    "kind": kind,
                    "side": side,
                    "images": images,
                    "image_sha256s": shas,
                    "question": q,
                    "options": opts,
                    "defectOptions": defect_options_for(check_id, kind),
                    "guidance": guid,
                }
                internal_items.append(item)
                if kind == "flagged":
                    flagged_added += 1
                else:
                    control_added += 1
        counts_by_check[check_id] = {"flagged": flagged_added, "control": control_added}

    _write_json(cache_dir / "audit_items_internal.json", {
        "reviewers": REVIEWERS,
        "rubric": RUBRIC,
        "design": DESIGN_TEXT,
        "items": internal_items,
    })

    # Write blinded manifests with two independent deterministic shuffle orders
    for fname, seed in (("blind_manifest.json", SHUFFLE_SEED_A), ("blind_manifest_b.json", SHUFFLE_SEED_B)):
        rng = np.random.default_rng(seed)
        order = rng.permutation(len(internal_items)).tolist()
        blind = [_blind_entry(internal_items[i]) for i in order]
        _write_json(cache_dir / fname, blind)

    # Also render non-audit episode detail keyframes into cache_dir/keyframes/ for privacy screening
    kf_dir = cache_dir / "keyframes"
    kf_dir.mkdir(parents=True, exist_ok=True)
    keyframe_manifest: list[dict] = []
    for eid in select.detail_ids(records):
        r = by_id[eid]
        if r.generation not in ("current", "legacy"):
            continue
        ep, sig, vpath = get_ep(eid)
        if vpath is None or sig is None:
            continue
        kf_specs = select_detail_keyframes(r, ep, sig)
        if not kf_specs:
            continue
        need_frames = {int(k["frame"]) for k in kf_specs}
        decoded = render.read_frames(vpath, need_frames)
        for k in kf_specs:
            f = int(k["frame"])
            if f not in decoded:
                continue
            if k["overlay"]:
                img = render.overlay(decoded[f], sig, f, sides=tuple(k["sides"]), markers=True)
            else:
                img = render.to_canvas(decoded[f])
            jpg = render.encode(img)
            fname = f"{eid[:8]}_f{f:05d}.jpg"
            render.write(jpg, kf_dir / fname)
            keyframe_manifest.append({
                "keyframe_id": f"{eid[:8]}_f{f:05d}",
                "episodeId": eid,
                "frame": f,
                "t": k["t"],
                "checkId": k["checkId"],
                "overlay": k["overlay"],
                "caption": k["caption"],
                "image": f"keyframes/{fname}",
                "publishImage": f"frames/{fname}",
                "image_sha256": render.sha(jpg),
            })

    _write_json(cache_dir / "keyframe_privacy_manifest.json", keyframe_manifest)

    return {
        "totalAuditItems": len(internal_items),
        "byCheck": counts_by_check,
        "keyframeCount": len(keyframe_manifest),
        "cacheDir": str(cache_dir),
        "blindManifestA": str(cache_dir / "blind_manifest.json"),
        "blindManifestB": str(cache_dir / "blind_manifest_b.json"),
        "keyframeManifest": str(cache_dir / "keyframe_privacy_manifest.json"),
    }


def _parse_label_file(path: Path) -> tuple[dict[str, dict], dict[str, dict]]:
    """Parse a reviewer label JSON file into (by_cache_key, by_item_id)."""
    if not path.exists():
        return {}, {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    by_ck: dict[str, dict] = {}
    by_id: dict[str, dict] = {}
    if isinstance(raw, list):
        entries = raw
        for e in entries:
            if not isinstance(e, dict):
                continue
            ck = e.get("cache_key") or e.get("cacheKey")
            if ck:
                by_ck[str(ck)] = e
            if e.get("id"):
                by_id[str(e["id"])] = e
    elif isinstance(raw, dict):
        src = raw.get("entries") if isinstance(raw.get("entries"), dict) else raw
        for k, e in src.items():
            if not isinstance(e, dict):
                continue
            # If the key looks like a 64-char sha256 hex, treat it as a cache_key
            if len(k) == 64 and all(c in "0123456789abcdef" for c in k.lower()):
                by_ck[k.lower()] = e
                if e.get("id"):
                    by_id[str(e["id"])] = e
            else:
                ck = e.get("cache_key") or e.get("cacheKey")
                if ck:
                    by_ck[str(ck).lower()] = e
                iid = str(e.get("id") or k)
                by_id[iid] = e
    return by_ck, by_id


def load_reviewer_labels(cache_dir: str | Path, internal_items: list[dict]) -> dict[str, dict[str, dict]]:
    """Return ``reviewer_id -> {item_id -> entry}`` for every valid cached label matching the item."""
    cache_dir = Path(cache_dir)
    out: dict[str, dict[str, dict]] = {}
    for rev in REVIEWERS:
        rid = rev["id"]
        by_ck, by_id = _parse_label_file(cache_dir / f"labels_{rid}.json")
        matched: dict[str, dict] = {}
        for item in internal_items:
            ck = cache_key(rid, item["question"], item["guidance"], item["options"], item["image_sha256s"])
            entry = by_ck.get(ck)
            if entry is None:
                cand = by_id.get(item["id"])
                if cand is not None:
                    stored_ck = cand.get("cache_key") or cand.get("cacheKey")
                    if stored_ck is None or str(stored_ck).lower() == ck:
                        entry = cand
            if entry is None:
                continue
            lab = entry.get("label")
            if lab not in item["options"]:
                raise ValueError(f"Invalid label {lab!r} for {rid} on item {item['id']} (allowed: {item['options']})")
            matched[item["id"]] = {
                "id": item["id"],
                "cache_key": ck,
                "label": lab,
                "reason": str(entry.get("reason") or "").strip(),
                "privacy_ok": bool(entry.get("privacy_ok", True)),
                "privacy_note": str(entry.get("privacy_note") or "").strip(),
            }
        out[rid] = matched
    return out


def load_keyframe_privacy(cache_dir: str | Path) -> set[str]:
    """Return set of keyframe_ids (``<ep8>_f<frame5>``) explicitly marked ``privacy_ok: false``."""
    cache_dir = Path(cache_dir)
    excluded: set[str] = set()
    p = cache_dir / "keyframe_privacy.json"
    if not p.exists():
        return excluded
    raw = json.loads(p.read_text(encoding="utf-8"))
    entries = raw if isinstance(raw, list) else (raw.get("entries") if isinstance(raw.get("entries"), (list, dict)) else raw)
    if isinstance(entries, dict):
        for k, v in entries.items():
            if isinstance(v, dict) and v.get("privacy_ok") is False:
                excluded.add(str(v.get("keyframe_id") or k))
    elif isinstance(entries, list):
        for v in entries:
            if isinstance(v, dict) and v.get("privacy_ok") is False:
                kid = v.get("keyframe_id") or v.get("id")
                if kid:
                    excluded.add(str(kid))
    return excluded


def summarize_check(check_id: str, items: list[dict], reviewer_ids: list[str]) -> dict | None:
    """Compute ``Check.audit`` matching ``web/src/lib/audit.ts`` exactly."""
    c_items = [it for it in items if it["checkId"] == check_id]
    if not c_items:
        return None

    def is_def(it: dict, rid: str) -> bool | None:
        lab = next((l["label"] for l in it["labels"] if l["reviewer"] == rid), None)
        if lab is None:
            return None
        return lab in it["defectOptions"]

    def all_models(it: dict) -> bool | None:
        calls = [is_def(it, rid) for rid in reviewer_ids]
        if not calls or any(c is None for c in calls):
            return None
        return all(calls)

    flagged = [it for it in c_items if it["kind"] == "flagged"]
    controls = [it for it in c_items if it["kind"] == "control"]
    f_rev = [it for it in flagged if all_models(it) is not None]
    c_rev = [it for it in controls if all_models(it) is not None]
    if not f_rev:
        return None
    f_conf = sum(1 for it in f_rev if all_models(it) is True)
    c_def = sum(1 for it in c_rev if all_models(it) is True)
    prec = stats.clopper_pearson(f_conf, len(f_rev))

    summary_obj: dict = {
        "flaggedReviewed": len(f_rev),
        "flaggedConfirmed": f_conf,
        "precision": prec.to_json(),
        "controlsReviewed": len(c_rev),
        "controlsWithDefect": c_def,
    }

    if len(reviewer_ids) >= 2:
        r0, r1 = reviewer_ids[0], reviewer_ids[1]
        xa, xb = [], []
        for it in c_items:
            va, vb = is_def(it, r0), is_def(it, r1)
            if va is not None and vb is not None:
                xa.append(va)
                xb.append(vb)
        if xa:
            k = stats.cohen_kappa(xa, xb)
            lo, hi = stats.kappa_bootstrap_ci(xa, xb, reps=KAPPA_BOOTSTRAP_REPS, seed=KAPPA_BOOTSTRAP_SEED)
            if all(math.isfinite(x) for x in (k, lo, hi)):
                summary_obj["agreement"] = {
                    "kappa": round(float(k), 4),
                    "ciLow": round(float(lo), 4),
                    "ciHigh": round(float(hi), 4),
                    "raters": [r0, r1],
                    "items": len(xa),
                }

    summary_obj["summary"] = (
        f"Both passes confirm {f_conf} of {len(f_rev)} flagged items "
        f"({100 * prec.rate:.0f}%, {100 * prec.lo:.0f}% to {100 * prec.hi:.0f}%) "
        f"and find the defect in {c_def} of {len(c_rev)} controls."
    )
    return summary_obj


def build_audit_set(cache_dir: str | Path = CACHE_DIR,
                    allow_missing: bool = False) -> tuple[dict, dict[str, dict], dict]:
    """Assemble ``audit.json``, per-check ``Check.audit`` summaries, and privacy/completeness stats."""
    cache_dir = Path(cache_dir)
    internal_path = cache_dir / "audit_items_internal.json"
    if not internal_path.exists():
        if allow_missing:
            empty = {"reviewers": REVIEWERS, "rubric": RUBRIC, "design": DESIGN_TEXT, "items": []}
            return empty, {}, {"totalPrepared": 0, "published": 0, "privacyExcluded": 0,
                               "excludedItemIds": [], "excludedEpisodeFrames": set(), "missingLabels": {}}
        raise FileNotFoundError(
            f"Missing {internal_path}. Run `python -m shipgate audit prepare` first."
        )

    internal = json.loads(internal_path.read_text(encoding="utf-8"))
    raw_items: list[dict] = internal["items"]
    reviewer_ids = [r["id"] for r in REVIEWERS]
    labels_by_rev = load_reviewer_labels(cache_dir, raw_items)

    published_items: list[dict] = []
    excluded_ids: list[str] = []
    excluded_ep_frames: set[tuple[str, int]] = set()
    missing_by_rev: dict[str, list[str]] = {rid: [] for rid in reviewer_ids}

    for item in raw_items:
        iid = item["id"]
        entries = {rid: labels_by_rev[rid].get(iid) for rid in reviewer_ids}
        # Privacy exclusion if EITHER reviewer marked privacy_ok: False
        if any(e is not None and not e["privacy_ok"] for e in entries.values()):
            excluded_ids.append(iid)
            excluded_ep_frames.add((item["episodeId"], int(item["frame"])))
            continue
        item_labels = []
        for rid in reviewer_ids:
            e = entries[rid]
            if e is None:
                missing_by_rev[rid].append(iid)
            else:
                item_labels.append({"reviewer": rid, "label": e["label"], "reason": e["reason"]})
        published_items.append({
            "id": iid,
            "checkId": item["checkId"],
            "episodeId": item["episodeId"],
            "frame": int(item["frame"]),
            "kind": item["kind"],
            "images": list(item["images"]),
            "question": item["question"],
            "options": list(item["options"]),
            "defectOptions": list(item["defectOptions"]),
            "labels": item_labels,
        })

    any_missing = any(missing_by_rev.values())
    if any_missing and not allow_missing:
        parts = [f"{rid}: {len(v)} missing" for rid, v in missing_by_rev.items() if v]
        raise RuntimeError(
            "Audit label cache is incomplete (" + ", ".join(parts) + "). "
            "Complete the blinded audit passes or pass --allow-missing-audit for a dry build."
        )

    # Shuffle published items deterministically so flagged and controls are interleaved
    rng = np.random.default_rng(SHUFFLE_SEED_A)
    if published_items:
        perm = rng.permutation(len(published_items)).tolist()
        published_items = [published_items[i] for i in perm]

    check_summaries: dict[str, dict] = {}
    for cid in select.AUDIT_CHECKS:
        s = summarize_check(cid, published_items, reviewer_ids)
        if s is not None:
            check_summaries[cid] = s

    audit_set = {
        "reviewers": REVIEWERS,
        "rubric": RUBRIC,
        "design": DESIGN_TEXT,
        "items": published_items,
    }
    info = {
        "totalPrepared": len(raw_items),
        "published": len(published_items),
        "privacyExcluded": len(excluded_ids),
        "excludedItemIds": excluded_ids,
        "excludedEpisodeFrames": excluded_ep_frames,
        "missingLabels": {rid: len(v) for rid, v in missing_by_rev.items()},
    }
    return audit_set, check_summaries, info


def copy_approved_audit_frames(audit_set: dict, out_dir: str | Path,
                               cache_dir: str | Path = CACHE_DIR) -> int:
    """Copy only the frames referenced by published (non-privacy-excluded) audit items."""
    cache_dir = Path(cache_dir)
    out_dir = Path(out_dir)
    copied = 0
    for item in audit_set["items"]:
        for rel in item["images"]:
            src = cache_dir / rel
            dst = out_dir / rel
            if not src.exists():
                raise FileNotFoundError(f"Missing rendered audit frame {src}")
            dst.parent.mkdir(parents=True, exist_ok=True)
            if not dst.exists() or dst.read_bytes() != src.read_bytes():
                shutil.copy2(src, dst)
            copied += 1
    return copied


def status_report(cache_dir: str | Path = CACHE_DIR) -> dict:
    """Validate cached reviewer labels and return a summary report for ``audit status``."""
    audit_set, summaries, info = build_audit_set(cache_dir=cache_dir, allow_missing=True)
    return {
        "totalPrepared": info["totalPrepared"],
        "published": info["published"],
        "privacyExcluded": info["privacyExcluded"],
        "excludedItemIds": info["excludedItemIds"],
        "missingLabels": info["missingLabels"],
        "byCheck": summaries,
    }
