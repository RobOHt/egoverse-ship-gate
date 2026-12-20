"""Planted-defect benchmark, frozen and versioned (the shape of "Hack-Verifiable Environments").

1. Draw candidate base episodes (60 current, 60 mono, at least 600 frames) with a fixed seed.
2. Run every gate and verifier check on them, report how many were already flagged, and remove those,
   instead of assuming the base is clean.
3. Plant each defect at each research size into every remaining episode (``shipgate.inject``).
4. Calibrate each per-frame score on the pooled frames of the cleaned base at a 0.1% false-alarm
   budget (episode-level jitter at 5% of clean episodes; exact rules keep their fixed operating point),
   and measure localized recall: a flagged frame within 2 frames of the planted frames.
5. Compare Mecka's glitch rule with slam_jump on the same planted head jumps with McNemar's exact test.
6. Write a manifest of episode ids, seeds, defect parameters and the thresholds used; its sha256 is the
   benchmark's version fingerprint. An existing manifest is reused, and the run fails if the recomputed
   thresholds drift from the frozen ones.
"""
from __future__ import annotations

import hashlib
import json
import os
import warnings
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from . import geometry as geo
from . import inject, signals, stats
from .analyze import EpisodeRecord
from .checks import FLAG_IDS, derived_streams, jitter, slam_jump, wrist_teleport
from .io import SIDES, Episode, load_episode

VERSION = "planted-v1"
SEED = 20261218
N_PER_SET = 60
MIN_FRAMES = 600
BUDGET = 1e-3
EPISODE_BUDGET = 0.05
TOL = 2
MANIFEST_DIR = Path(__file__).resolve().parent.parent / "bench"
DEFECT_ORDER = ["zero_gap", "hold_gap", "linear_gap", "jitter", "spike", "head_jump", "swap", "bone"]
DETECTORS = {
    "zero_gap": ["zero_rows"],
    "hold_gap": ["exact_fill_rule", "wrist_teleport"],
    "linear_gap": ["exact_fill_rule", "wrist_teleport"],
    "jitter": ["jitter"],
    "spike": ["wrist_teleport", "acceleration_rule"],
    "head_jump": ["slam_jump", "mecka_glitch_rule"],
    "swap": ["derived_streams", "wrist_teleport"],
    "bone": ["skeleton_break"],
}
FIXED = {"zero_rows", "exact_fill_rule", "mecka_glitch_rule"}
EPISODE_LEVEL = {"jitter"}
REFERENCE = {"exact_fill_rule": "research hold and straight-line fill rules",
             "acceleration_rule": "research acceleration score (worst joint second difference)",
             "mecka_glitch_rule": "Mecka's reproduced glitch rule (head step over 5 cm or 10 degrees)"}


# --------------------------------------------------------------------------------- detectors
def frame_scores(ep: Episode, sig: signals.Signals, conv: str) -> dict[str, np.ndarray]:
    T = ep.T
    out: dict[str, np.ndarray] = {}
    zero = np.zeros(T, bool)
    fill = np.zeros(T, bool)
    acc = np.zeros(T)
    bone = np.zeros(T)
    for s in SIDES:
        k = ep.kp.get(s)
        if k is None:
            continue
        flat = k.reshape(T, -1)
        zero |= np.all(flat == 0, axis=1)
        d1 = np.r_[np.inf, np.abs(np.diff(flat, axis=0)).max(axis=1)]
        hold = d1 < 1e-9
        d2 = np.abs(flat[2:] - 2 * flat[1:-1] + flat[:-2]).max(axis=1)
        lin = np.r_[False, (d2 < 1e-9) & (d1[1:-1] >= 1e-9), False]
        fill |= (hold | lin) & ~np.all(flat == 0, axis=1)
        h = sig.hand(s)
        a = np.zeros(T)
        if T > 2:
            a[1:-1] = np.where(h.trip, h.acc.max(axis=1), 0.0) * ep.fps * ep.fps
        acc = np.maximum(acc, a)
        bone = np.maximum(bone, signals.bone_dev_floor(h))
    out["zero_rows"] = zero.astype(float)
    out["exact_fill_rule"] = fill.astype(float)
    out["acceleration_rule"] = acc
    out["skeleton_break"] = bone
    out["wrist_teleport"] = wrist_teleport.score(sig)
    out["slam_jump"] = slam_jump.score(sig)
    out["mecka_glitch_rule"] = ((sig.head_step > 0.05) | (sig.head_ang > 10)).astype(float)
    out["derived_streams"] = derived_streams.frame_score(ep, sig, conv)
    return out


def _near(lab: np.ndarray) -> np.ndarray:
    return np.convolve(lab.astype(float), np.ones(2 * TOL + 1), "same") > 0


def _work(args):
    """Clean scores and planted-window maxima for one base episode (runs in a worker process)."""
    path, subset, prefix, conv, plants = args
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        ep = load_episode(path, subset=subset, prefix=prefix)
        sig = signals.compute(ep)
        clean = frame_scores(ep, sig, conv)
        clean_jitter = jitter.episode_jitter_mm(sig)
        planted = []
        for p in plants:
            e, lab = inject.apply(ep, p)
            sg = signals.compute(e)
            near = _near(lab)
            sc = frame_scores(e, sg, conv)
            row = {"key": p["key"], "max_in_window": {}, "jitter": None}
            for det in DETECTORS[p["defect"]]:
                if det == "jitter":
                    row["jitter"] = jitter.episode_jitter_mm(sg)
                else:
                    row["max_in_window"][det] = float(sc[det][near].max()) if near.any() else 0.0
            planted.append(row)
    return {"id": ep.id, "T": ep.T, "clean": {k: v.astype(np.float32) for k, v in clean.items()},
            "clean_jitter": clean_jitter, "planted": planted}


# --------------------------------------------------------------------------------- manifest
def canonical(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, indent=1, ensure_ascii=True).encode("utf-8")


def draw_manifest(records: list[EpisodeRecord], seed: int = SEED, n: int = N_PER_SET) -> dict:
    rng = np.random.default_rng(seed)
    cands, removed, used = {}, {}, {}
    for gen in ("current", "mono"):
        pool = sorted(r.id for r in records if r.generation == gen and r.T >= MIN_FRAMES)
        pick = sorted(rng.choice(pool, size=min(n, len(pool)), replace=False).tolist())
        cands[gen] = pick
        by = {r.id: r for r in records}
        removed[gen] = [{"id": i, "flags": [f for f in by[i].flags if f in FLAG_IDS]} for i in pick if by[i].flags]
        used[gen] = [i for i in pick if not by[i].flags]
    by = {r.id: r for r in records}
    plants = []
    for gen in ("current", "mono"):
        for eid in used[gen]:
            T = by[eid].T
            for d in DEFECT_ORDER:
                for size in inject.DEFECTS[d]["sizes"]:
                    p = inject.draw_plant(rng, T, d, size)
                    p.update(key=f"{gen}/{eid}/{d}/{size}", episode=eid, generation=gen)
                    plants.append(p)
    import datetime as _dt
    return {
        "version": VERSION,
        "frozenAt": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "seed": seed,
        "candidateRule": (f"episodes with at least {MIN_FRAMES} frames, {n} per generation, drawn with "
                          f"numpy.random.default_rng({seed}).choice from the sorted ids without replacement"),
        "candidates": cands,
        "removedPreExisting": removed,
        "used": used,
        "defects": inject.DEFECTS,
        "detectors": {d: DETECTORS[d] for d in DEFECT_ORDER},
        "budget": {"frame": BUDGET, "episode": EPISODE_BUDGET, "toleranceFrames": TOL},
        "plants": plants,
    }


# --------------------------------------------------------------------------------- run
def run(records: list[EpisodeRecord], manifest_path: str | os.PathLike | None = None, workers: int = 4) -> tuple[dict, dict]:
    """Returns (Benchmark JSON, facts). Writes the manifest when it does not exist yet."""
    manifest_path = Path(manifest_path or MANIFEST_DIR / f"{VERSION}.manifest.json")
    by = {r.id: r for r in records}
    frozen = None
    if manifest_path.exists():
        frozen = json.loads(manifest_path.read_text(encoding="utf-8"))
        man = {k: v for k, v in frozen.items() if k != "thresholds"}
    else:
        man = draw_manifest(records)
    jobs = []
    for gen in ("current", "mono"):
        for eid in man["used"][gen]:
            r = by[eid]
            conv = "post_fix" if gen == "mono" else "pre_fix"
            jobs.append((r.path, r.subset, r.prefix, conv, [p for p in man["plants"] if p["episode"] == eid]))
    if workers > 1:
        with ProcessPoolExecutor(max_workers=workers) as ex:
            outs = list(ex.map(_work, jobs))
    else:
        outs = [_work(j) for j in jobs]
    gen_of = {eid: g for g in ("current", "mono") for eid in man["used"][g]}
    thresholds, far = {}, {}
    for gen in ("current", "mono"):
        go = [o for o in outs if gen_of[o["id"]] == gen]
        thr, fa = {}, {}
        for det in go[0]["clean"]:
            pooled = np.concatenate([o["clean"][det] for o in go]).astype(float)
            if det in FIXED:
                thr[det] = 0.5
            else:
                thr[det] = float(np.quantile(pooled, 1 - BUDGET))
            fa[det] = float((pooled > thr[det]).mean())
        cj = np.array([o["clean_jitter"] for o in go], float)
        thr["jitter"] = float(np.quantile(cj, 1 - EPISODE_BUDGET))
        fa["jitter"] = float((cj > thr["jitter"]).mean())
        # Mecka's rule also as an episode-level false alarm rate (any glitch frame in a clean episode)
        fa["mecka_glitch_rule_episodes"] = float(np.mean([o["clean"]["mecka_glitch_rule"].max() > 0.5 for o in go]))
        thresholds[gen], far[gen] = thr, fa
    if frozen is not None:
        old = frozen.get("thresholds", {})
        for gen, thr in thresholds.items():
            for det, v in thr.items():
                ov = old.get(gen, {}).get(det)
                if ov is None or abs(ov - v) > 1e-9 * max(1.0, abs(v)):
                    raise RuntimeError(f"benchmark drift: threshold {gen}/{det} is {v}, frozen {ov}; bump VERSION")
    else:
        man["thresholds"] = thresholds
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_bytes(canonical(man))
    sha = hashlib.sha256(manifest_path.read_bytes()).hexdigest()
    frozen_at = json.loads(manifest_path.read_text(encoding="utf-8")).get("frozenAt")
    # ---------------------------------------------------------------- recall
    plant_by_key = {p["key"]: p for p in man["plants"]}
    det_rows = []  # (gen, defect, size, det, detected, episode)
    gate_rows = []
    for o in outs:
        gen = gen_of[o["id"]]
        thr = thresholds[gen]
        for row in o["planted"]:
            p = plant_by_key[row["key"]]
            for det in DETECTORS[p["defect"]]:
                if det == "jitter":
                    hit = row["jitter"] is not None and row["jitter"] > thr["jitter"]
                else:
                    hit = row["max_in_window"][det] > thr[det]
                det_rows.append((gen, p["defect"], p["size"], det, bool(hit), o["id"]))
                if det in ("slam_jump", "wrist_teleport") and p["defect"] in ("spike", "head_jump"):
                    gate_rows.append((gen, p["defect"], p["size"], det, row["max_in_window"][det] > 0.30))
    results = []
    for gen in ("current", "mono"):
        for d in DEFECT_ORDER:
            for det in DETECTORS[d]:
                for size in inject.DEFECTS[d]["sizes"]:
                    hits = [h for g, dd, s, de, h, _ in det_rows if g == gen and dd == d and s == size and de == det]
                    if not hits:
                        continue
                    results.append({"defectId": d, "checkId": det,
                                    "checkVersion": "reference" if det in REFERENCE else "v1",
                                    "generation": gen, "size": size, "recall": float(np.mean(hits)), "n": len(hits),
                                    "falseAlarmRate": far[gen][det]})
    # ---------------------------------------------------------------- McNemar on planted head jumps
    comparisons = []
    for gen in ("current", "mono"):
        for size in inject.DEFECTS["head_jump"]["sizes"]:
            a = {e: h for g, d, s, de, h, e in det_rows if g == gen and d == "head_jump" and s == size and de == "mecka_glitch_rule"}
            b = {e: h for g, d, s, de, h, e in det_rows if g == gen and d == "head_jump" and s == size and de == "slam_jump"}
            ks = sorted(a)
            a_only = sum(a[k] and not b[k] for k in ks)
            b_only = sum(b[k] and not a[k] for k in ks)
            both = sum(a[k] and b[k] for k in ks)
            neither = sum((not a[k]) and (not b[k]) for k in ks)
            comparisons.append({
                "label": (f"Mecka's glitch rule (clean frames flagged {100 * far[gen]['mecka_glitch_rule']:.2f}%, clean "
                          f"episodes {100 * far[gen]['mecka_glitch_rule_episodes']:.0f}%) against slam_jump calibrated "
                          f"at {100 * BUDGET:.1f}% of clean frames"),
                "a": "mecka_glitch_rule", "b": "slam_jump", "defectId": "head_jump", "generation": gen, "size": size,
                "aOnly": int(a_only), "bOnly": int(b_only), "both": int(both), "neither": int(neither),
                "mcnemarP": stats.mcnemar_exact(int(a_only), int(b_only)),
            })
    base = []
    for gen in ("current", "mono"):
        base.append({"generation": gen, "candidates": len(man["candidates"][gen]),
                     "preExistingFlagged": len(man["removedPreExisting"][gen]),
                     "removed": len(man["removedPreExisting"][gen]), "used": len(man["used"][gen])})
    gate_recall = {}
    for gen, d, s, det, h in gate_rows:
        gate_recall.setdefault((gen, d, det, s), []).append(h)
    facts = {"thresholds": thresholds, "falseAlarm": far, "sha256": sha, "manifest": str(manifest_path),
             "gateThresholdRecall": {f"{g}/{d}/{det}/{s}": float(np.mean(v)) for (g, d, det, s), v in gate_recall.items()},
             "removed": man["removedPreExisting"]}
    notes = _notes(man, base, thresholds, far, facts)
    bench = {
        "version": man["version"],
        "frozenAt": frozen_at or "",
        "seed": man["seed"],
        "manifestSha256": sha,
        "base": base,
        "defects": [{"id": d, "label": inject.DEFECTS[d]["label"], "sizes": inject.DEFECTS[d]["sizes"],
                     "unit": inject.DEFECTS[d]["unit"], "description": inject.DEFECTS[d]["description"]} for d in DEFECT_ORDER],
        "results": results,
        "comparisons": comparisons,
        "notes": notes,
    }
    return bench, facts


def _notes(man, base, thr, far, facts) -> list[str]:
    from collections import Counter

    out = []
    for b in base:
        flags = Counter(f for r in man["removedPreExisting"][b["generation"]] for f in r["flags"])
        fl = ", ".join(f"{k} {v}" for k, v in sorted(flags.items()))
        out.append(f"{b['preExistingFlagged']} of {b['candidates']} {b['generation']} candidates were already flagged "
                   f"by a gate or verifier check ({fl}) and were removed before planting, so {b['used']} remain.")
    out.append("Recall is localized: a planted copy counts as caught when the detector flags a frame within 2 frames "
               "of the planted frames. Jitter is an episode statistic, calibrated so 5% of clean episodes are flagged.")
    out.append(f"Calibrated thresholds at a {100 * BUDGET:.1f}% frame budget, current and mono: head step for "
               f"slam_jump {100 * thr['current']['slam_jump']:.1f} and {100 * thr['mono']['slam_jump']:.1f} cm, wrist "
               f"step {100 * thr['current']['wrist_teleport']:.1f} and {100 * thr['mono']['wrist_teleport']:.1f} cm, "
               f"acceleration {thr['current']['acceleration_rule']:.0f} and {thr['mono']['acceleration_rule']:.0f} m/s2, "
               f"bone deviation {100 * thr['current']['skeleton_break']:.0f}% and {100 * thr['mono']['skeleton_break']:.0f}%.")
    gr = facts["gateThresholdRecall"]
    worst = max(gr.values()) if gr else 0.0
    out.append(f"At the gate's own fixed thresholds (0.30 m for slam_jump and wrist_teleport), the largest recall on "
               f"any planted hand glitch or head jump (at most 10 cm) is {100 * worst:.0f}%. The gate thresholds target "
               "teleport-scale defects with no false alarms on clean data; the calibrated scores show how far below "
               "them a defect can hide.")
    out.append("hand_out_of_view and placeholder_head_pose have no planted floor. Planting a hand outside the image is "
               "circular because the projection is the label, and a constant head pose is an exact rule, so both "
               "are measured by the blinded audit instead.")
    out.append("Zeros, holds and straight lines are exact signatures, so exact rules catch them at no false alarms. "
               "A learned gap filler would write natural motion that none of these rules sees.")
    out.append(f"Mecka's glitch rule flags {100 * far['mono']['mecka_glitch_rule_episodes']:.0f}% of clean mono episodes "
               f"and {100 * far['current']['mecka_glitch_rule_episodes']:.0f}% of clean current ones, because real mono "
               "head motion already crosses 5 cm or 10 degrees in one frame.")
    out.append("Single defects on one hand at a time miss failures that arrive together, and recall says nothing "
               "about severity or about precision in deployment, which the audit measures.")
    return out
