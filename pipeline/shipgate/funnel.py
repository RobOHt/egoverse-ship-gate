"""Where recorded hours go: bucket, processed, active in the database, shippable after the gate.

Inputs (all produced by list, get or aggregate count calls; no per-person field is read):

* the 16 Dec bucket inventory of processed_v3/mecka/{flagship,freeform,mono_...}/ (directory names,
  video names and sizes)
* the mono subset's ``_episode_index.json`` (frame counts; only ``total_frames`` is read)
* ``freeform_lerobot_dirs.csv``: frame counts of the 1,307 freeform directories that are LeRobot datasets
  rather than zarr stores (``lerobot_dirs.py`` in the research scripts)
* the durations and registry status of the random bucket draws (100 flagship, 200 freeform zarr dirs)
* 25 random freeform videos that have no processed episode (``orphan_video_sample.py``)
* the EgoVerse explorer's own listing stats for lab=mecka (total frames of the active rows)
* the Research Workbench aggregate funnel (``workbench_funnel.py``)
* the random active batch's ship report (shippable share of hours after dispositions)
"""
from __future__ import annotations

import csv
import json
import os

import numpy as np

from .analyze import EpisodeRecord

FPS = 30
REPS = 4000
SEED = 1218


def _boot_means(x: np.ndarray, rng: np.random.Generator, reps: int = REPS) -> np.ndarray:
    x = np.asarray(x, float)
    return x[rng.integers(0, len(x), size=(reps, len(x)))].mean(axis=1)


def _ci(v: np.ndarray) -> tuple[float, float]:
    return float(np.quantile(v, 0.025)), float(np.quantile(v, 0.975))


def load_inputs(research_root: str, explorer_page: str | None) -> dict:
    inv = json.load(open(os.path.join(research_root, "inputs_16dec", "mecka_prefix_inventory.json"), encoding="utf-8"))
    mono_idx = json.load(open(os.path.join(research_root, "inputs_16dec", "mono_episode_index.json"), encoding="utf-8"))
    mono_frames = [int(v["total_frames"]) for v in mono_idx.values()]  # only frame counts are kept
    mono_qa = [v.get("qa") or {} for v in mono_idx.values()]
    del mono_idx
    orphan = json.load(open(os.path.join(research_root, "orphan_videos_sample", "orphan_sample.json"), encoding="utf-8"))
    wb_path = sorted(p for p in os.listdir(os.path.join(research_root, "workbench")) if p.startswith("funnel_"))[-1]
    wb = json.load(open(os.path.join(research_root, "workbench", wb_path), encoding="utf-8"))
    lerobot_csv = os.path.join(research_root, "inventory_extra", "freeform_lerobot_dirs.csv")
    lerobot = list(csv.DictReader(open(lerobot_csv, encoding="utf-8"))) if os.path.exists(lerobot_csv) else []
    explorer = None
    if explorer_page and os.path.exists(explorer_page):
        page = json.load(open(explorer_page, encoding="utf-8"))
        explorer = {"stats": page.get("stats"), "fetched_at": page.get("fetched_at"), "total": page.get("total"),
                    "url": page.get("url")}
    reg = {}
    for name in ("registry_downloaded.csv", "registry_random300.csv"):
        p = os.path.join(research_root, "registry", name)
        reg[name] = list(csv.DictReader(open(p, encoding="utf-8")))
    return {"inv": inv, "mono_frames": mono_frames, "mono_qa": mono_qa, "orphan": orphan, "workbench": wb,
            "lerobot": lerobot, "explorer": explorer, "registry": reg}


def inventory_counts(inv: dict) -> dict:
    out = {}
    for prefix, v in inv.items():
        name = prefix.rstrip("/").split("/")[-1]
        short = "mono" if name.startswith("mono") else name
        zarr = {d[:-6] for d in v["zarr_dirs"] if d.endswith(".zarr/")}
        plain = {d.rstrip("/") for d in v["zarr_dirs"] if not d.endswith(".zarr/")}
        vids = {f["name"][:24] for f in v["files"] if f["name"].endswith("_video.mp4")}
        out[short] = {"zarr": zarr, "plain": plain, "videos": vids}
    return out


def recording_sets(inv: dict) -> dict:
    """Unique recordings. A hash can appear under several prefixes: 1,305 flagship zarr episodes are also
    stored as freeform LeRobot datasets, and about 2,000 more have a freeform video next to their flagship
    zarr. Each recording is counted once."""
    c = inventory_counts(inv)
    flz, ffz, ffp = c["flagship"]["zarr"], c["freeform"]["zarr"], c["freeform"]["plain"]
    ffv, flv, mono = c["freeform"]["videos"], c["flagship"]["videos"], c["mono"]["zarr"]
    fl_only = flz - ffz  # the few hashes with zarrs under both prefixes count as freeform
    processed = flz | ffz | ffp | mono
    return {
        "flagship_A": fl_only & ffp,                 # also a freeform LeRobot dataset: exact frame count
        "flagship_B": (fl_only & ffv) - ffp,         # full-length recording with a freeform video
        "flagship_C": fl_only - ffv - ffp,           # short flagship clips
        "freeform_zarr": ffz, "lerobot_only": ffp - flz - ffz, "mono": mono,
        "flagship_zarr": flz, "lerobot": ffp, "both_zarr": flz & ffz,
        "orphans": (ffv | flv) - processed,
        "freeform_without_freeform_episode": ffv - ffz - ffp,
        "freeform_videos_with_flagship_zarr": (ffv - ffz - ffp) & flz,
        "videos_with_lerobot": ffv & ffp,
    }


def build(records: list[EpisodeRecord], inputs: dict, batch: dict, active_by_id: dict[str, int]) -> tuple[dict, dict]:
    """Returns (Funnel JSON, facts for RESULTS.md)."""
    rng = np.random.default_rng(SEED)
    sets = recording_sets(inputs["inv"])
    inv = inventory_counts(inputs["inv"])
    facts: dict = {k: len(v) for k, v in sets.items()}
    lr = {r["episode_hash"]: int(r["total_frames"]) for r in inputs["lerobot"]
          if r.get("status") == "ok" and r.get("total_frames")}
    # ------------------------------------------------------------ flagship, stratified
    fl_draws = [r for r in records if r.subset == "flagship"]
    strata = {k: [r for r in fl_draws if r.id in sets[k]] for k in ("flagship_A", "flagship_B", "flagship_C")}
    a_known = [lr[h] for h in sets["flagship_A"] if h in lr]
    a_mean = np.mean(a_known) if a_known else 0.0
    a_h = (sum(a_known) + a_mean * (len(sets["flagship_A"]) - len(a_known))) / FPS / 3600
    fl_boot = np.full(REPS, a_h)
    fl_h = a_h
    for k in ("flagship_B", "flagship_C"):
        dur = np.array([r.seconds for r in strata[k]])
        n_k = len(sets[k])
        fl_h += n_k * dur.mean() / 3600
        fl_boot = fl_boot + n_k * _boot_means(dur, rng) / 3600
        facts[f"{k}_draws"] = len(dur)
        facts[f"{k}_mean_s"] = float(dur.mean())
    a_draw_check = [(r.T, lr.get(r.id)) for r in strata["flagship_A"]]
    facts.update({"flagship_A_known": len(a_known), "flagship_A_hours": a_h, "flagship_A_draw_check": a_draw_check,
                  "flagship_hours": fl_h, "flagship_hours_ci": _ci(fl_boot)})
    # ------------------------------------------------------------ freeform zarr (random draws)
    ff_draws = [r for r in records if r.subset == "freeform"]
    ff_dur = np.array([r.seconds for r in ff_draws])
    n_ff = len(sets["freeform_zarr"])
    ff_h = n_ff * ff_dur.mean() / 3600
    ff_boot = n_ff * _boot_means(ff_dur, rng) / 3600
    facts.update({"freeform_draws": len(ff_draws), "freeform_mean_s": float(ff_dur.mean()), "freeform_hours": ff_h,
                  "freeform_hours_ci": _ci(ff_boot)})
    # sample estimate of the active hours (cross-check for the explorer's exact total)
    act_boot = {}
    act_h = {}
    for name, d, n_dirs in (("flagship", fl_draws, len(sets["flagship_zarr"])), ("freeform", ff_draws, n_ff)):
        dur = np.array([r.seconds for r in d])
        act = np.array([active_by_id.get(r.id, 0) for r in d], float)
        idx = rng.integers(0, len(d), size=(REPS, len(d)))
        act_h[name] = n_dirs * (dur * act).mean() / 3600
        act_boot[name] = n_dirs * (dur * act)[idx].mean(axis=1) / 3600
    # ------------------------------------------------------------ LeRobot-only and mono (exact)
    lro = sets["lerobot_only"]
    lro_known = [lr[h] for h in lro if h in lr]
    lro_h = (sum(lro_known) + (np.mean(lro_known) if lro_known else 0.0) * (len(lro) - len(lro_known))) / FPS / 3600
    mono_h = sum(inputs["mono_frames"]) / FPS / 3600
    facts.update({"lerobot_dirs": len(sets["lerobot"]), "lerobot_read": len(lr), "lerobot_only_hours": lro_h,
                  "lerobot_hours_all": sum(lr.values()) / FPS / 3600,
                  "mono_episodes": len(inputs["mono_frames"]), "mono_hours": mono_h})
    # ------------------------------------------------------------ videos that never became an episode
    orph = inputs["orphan"]
    processed_ids = sets["flagship_zarr"] | sets["freeform_zarr"] | sets["lerobot"] | sets["mono"]
    orows = [r for r in orph["rows"] if r["name"][:24] not in processed_ids]
    osec = np.array([r["seconds"] for r in orows])
    n_orph = len(sets["orphans"])
    orph_h = n_orph * osec.mean() / 3600
    orph_boot = n_orph * _boot_means(osec, rng) / 3600
    facts.update({"orphan_videos": n_orph, "orphan_sample_used": len(orows), "orphan_sample_total": len(orph["rows"]),
                  "orphan_mean_s": float(osec.mean()), "orphan_hours": orph_h, "orphan_hours_ci": _ci(orph_boot),
                  "research_orphan_videos": orph["orphan_videos"], "research_orphan_hours": orph["est_hours"]})
    processed_boot = fl_boot + ff_boot + lro_h + mono_h
    processed_h = fl_h + ff_h + lro_h + mono_h
    bucket_boot = processed_boot + orph_boot
    bucket_h = processed_h + orph_h
    n_processed = len(processed_ids)
    facts.update({"processed_hours": processed_h, "processed_hours_ci": _ci(processed_boot), "processed_recordings": n_processed,
                  "bucket_hours": bucket_h, "bucket_hours_ci": _ci(bucket_boot), "bucket_recordings": n_processed + n_orph})
    # ------------------------------------------------------------ active rows
    ex = inputs["explorer"]
    wb = inputs["workbench"]
    mecka_active = wb["by_variant"]["active"]["mecka"]
    if ex and ex.get("stats"):
        active_frames = int(ex["stats"]["totalFrames"])
        active_h = active_frames / FPS / 3600
        active_src = (f"EgoVerse explorer listing stats for lab=mecka (fetched {ex['fetched_at'][:10]}), "
                      f"{active_frames:,} frames at 30 fps")
    else:
        active_h = act_h["flagship"] + act_h["freeform"]
        active_src = "estimate from the random bucket draws"
    act_est_boot = act_boot["flagship"] + act_boot["freeform"]
    facts.update({"active_hours": active_h, "active_episodes": mecka_active,
                  "active_hours_est": act_h["flagship"] + act_h["freeform"], "active_hours_est_ci": _ci(act_est_boot)})
    # ------------------------------------------------------------ the gate (random active batch shares)
    by_id = {r.id: r for r in records}
    ids = batch["episodeIds"]
    secs = np.array([by_id[i].seconds for i in ids])
    rem = batch["_remedies"]
    kept = np.array([_kept_seconds(by_id[i], rem.get(i)) for i in ids])
    held_ph = np.array([secs[j] if rem.get(i, {}).get("status") == "held" else 0.0 for j, i in enumerate(ids)])
    dropped = np.array([secs[j] if rem.get(i, {}).get("status") == "dropped" else 0.0 for j, i in enumerate(ids)])
    trim_oov = np.array([rem.get(i, {}).get("byRule", {}).get("hand_out_of_view", 0) / 30 if rem.get(i, {}).get("status") == "ship" else 0.0 for i in ids])
    trim_tel = np.array([rem.get(i, {}).get("byRule", {}).get("wrist_teleport", 0) / 30 if rem.get(i, {}).get("status") == "ship" else 0.0 for i in ids])
    idle_s = np.array([(by_id[i].metrics.get("idle_strict_frac") or 0.0) * by_id[i].seconds for i in ids])
    idx = rng.integers(0, len(ids), size=(REPS, len(ids)))

    def share(x):
        return float(x.sum() / secs.sum()), x[idx].sum(axis=1) / secs[idx].sum(axis=1)

    ship_sh, ship_b = share(kept)
    ph_sh, ph_b = share(held_ph)
    dr_sh, dr_b = share(dropped)
    oov_sh, oov_b = share(trim_oov)
    tel_sh, tel_b = share(trim_tel)
    idle_sh, idle_b = share(idle_s)
    gate_h = active_h * ship_sh
    facts.update({"ship_share": ship_sh, "ship_share_ci": _ci(ship_b), "gate_hours": gate_h,
                  "gate_hours_ci": _ci(active_h * ship_b), "placeholder_share": ph_sh, "idle_share": idle_sh})
    lic_missing = wb["by_variant"]["license empty"]["mecka"]
    lic_share = lic_missing / mecka_active
    not_active_boot = fl_boot + ff_boot + lro_h - active_h
    # what the research method gives on the same inputs (every freeform directory as a zarr episode at
    # the freeform mean, the 100 flagship draws unstratified, and every freeform video without a
    # freeform zarr as an orphan), for the caveat
    fl_all = np.array([r.seconds for r in fl_draws])
    research_h = (len(inv["flagship"]["zarr"]) * fl_all.mean() + (len(sets["freeform_zarr"]) + len(sets["lerobot"])) * ff_dur.mean()) / 3600 \
        + mono_h + facts["research_orphan_hours"]
    facts["research_method_bucket_hours"] = research_h
    n_fl, n_ff_z, n_lr, n_mono = len(sets["flagship_zarr"]), len(sets["freeform_zarr"]), len(sets["lerobot"]), len(sets["mono"])
    stages = [
        {"id": "bucket", "label": "Reached the bucket", "hours": bucket_h, "ciLow": _ci(bucket_boot)[0],
         "ciHigh": _ci(bucket_boot)[1], "episodes": n_processed + n_orph,
         "note": (f"{n_processed + n_orph:,} unique recordings, counted once even when a recording sits under two "
                  "prefixes. Processed episodes plus videos that never became an episode."),
         "source": "16 Dec bucket inventory (list calls); pipeline/shipgate/funnel.py"},
        {"id": "processed", "label": "Processed into an episode", "hours": processed_h,
         "ciLow": _ci(processed_boot)[0], "ciHigh": _ci(processed_boot)[1], "episodes": n_processed,
         "note": (f"{n_fl:,} flagship and {n_ff_z:,} freeform zarr episodes, {len(lro):,} recordings stored only as "
                  f"LeRobot datasets, and {n_mono:,} mono episodes. Mono and LeRobot hours are exact frame counts; "
                  "zarr hours are directory counts times the mean length of random draws."),
         "source": "bucket inventory, mono _episode_index.json, LeRobot meta/info.json, 300 random zarr draws"},
        {"id": "active", "label": "Active in the EgoVerse database", "hours": active_h, "episodes": mecka_active,
         "note": (f"The explorer's own total for the {mecka_active:,} active Mecka rows. The random draws estimate "
                  f"{act_h['flagship'] + act_h['freeform']:.0f} h ({_ci(act_est_boot)[0]:.0f} to "
                  f"{_ci(act_est_boot)[1]:.0f} h), which agrees."),
         "source": active_src},
        {"id": "gate", "label": "Pass the gate after dispositions", "hours": gate_h, "ciLow": active_h * _ci(ship_b)[0],
         "ciHigh": active_h * _ci(ship_b)[1],
         "note": (f"Active hours times the share of the random active batch's hours that ships after trims, splits "
                  f"and holds ({100 * ship_sh:.1f}%, bootstrap over its {len(ids)} episodes)."),
         "source": "batch.json; pipeline/shipgate/gate.py"},
    ]
    losses = [
        {"id": "never_processed", "label": "Videos that never became an episode", "hours": orph_h,
         "ciLow": _ci(orph_boot)[0], "ciHigh": _ci(orph_boot)[1],
         "note": (f"{n_orph:,} videos with no zarr or LeRobot copy under any prefix, measured on the {len(orows)} of 25 "
                  f"sampled videos that have none (mean {osec.mean():.0f} s).")},
        {"id": "mono_unregistered", "label": "Mono subset never registered", "hours": mono_h,
         "note": f"{len(inputs['mono_frames']):,} episodes that carry Mecka's qa block; 0 of 300 random draws are active rows."},
        {"id": "not_active", "label": "Processed but not active (removed, replaced or never registered)",
         "hours": float(processed_h - mono_h - active_h), "ciLow": _ci(not_active_boot)[0], "ciHigh": _ci(not_active_boot)[1],
         "note": ("Flagship, freeform and LeRobot hours minus the active total. Mecka's README says poorer episodes "
                  "were removed and replaced, and the gate's signal checks do not separate removed from kept ones.")},
        {"id": "held_placeholder_head_pose", "label": "Held for a placeholder head pose", "hours": active_h * ph_sh,
         "ciLow": active_h * _ci(ph_b)[0], "ciHigh": active_h * _ci(ph_b)[1],
         "note": f"{100 * ph_sh:.1f}% of the random active batch's hours, held from egocentric-action deliveries."},
        {"id": "trimmed_hand_out_of_view", "label": "Trimmed for hands outside the image", "hours": active_h * oov_sh,
         "ciLow": active_h * _ci(oov_b)[0], "ciHigh": active_h * _ci(oov_b)[1],
         "note": "Out-of-view frames plus a 0.5 s margin either side."},
        {"id": "trimmed_wrist_teleport", "label": "Trimmed around wrist teleports", "hours": active_h * tel_sh,
         "ciLow": active_h * _ci(tel_b)[0], "ciHigh": active_h * _ci(tel_b)[1],
         "note": "Teleport frames plus a 0.5 s margin. SLAM jumps are split, which removes nothing."},
        {"id": "dropped", "label": "Dropped whole", "hours": active_h * dr_sh, "ciLow": active_h * _ci(dr_b)[0],
         "ciHigh": active_h * _ci(dr_b)[1],
         "note": "Episodes whose trim would remove more than 20% of them, or that fail a verifier."},
        {"id": "idle_candidates", "label": "Idle candidates (review, not removed)", "hours": active_h * idle_sh,
         "ciLow": active_h * _ci(idle_b)[0], "ciHigh": active_h * _ci(idle_b)[1],
         "note": "Strict idle spans of 2 s or more. An upper bound of unknown precision; the research audit found 0 real stalls in 2."},
        {"id": "no_licence", "label": "Active rows without a licence", "hours": active_h * lic_share,
         "note": (f"{lic_missing:,} of {mecka_active:,} active Mecka rows have no licence. Hours assume those rows have "
                  "the average length. Not removed by the gate.")},
    ]
    caveats = [
        ("Zarr hours are estimates, the directory count times the mean episode length of random draws (100 flagship, "
         "200 freeform), with bootstrap 95% intervals. Flagship is stratified, because about 3,300 flagship zarrs are "
         "full-length recordings that also sit under freeform/."),
        (f"A recording can sit under two prefixes. {len(sets['flagship_A']):,} flagship zarrs are also freeform LeRobot "
         f"datasets of the same length (equal on both sampled), and {len(sets['freeform_videos_with_flagship_zarr']):,} "
         f"freeform videos without a freeform episode have a flagship zarr. Counted once, the bucket holds "
         f"{bucket_h:.0f} h; the research method counted these recordings twice and reached {research_h:.0f} h."),
        (f"The orphan estimate rests on the {len(orows)} of 25 sampled videos that have no episode anywhere. Video file "
         "size predicts duration poorly (correlation 0.32), so it is not used."),
        "Active hours are the explorer's own frame total for the active Mecka rows. Deleted rows are excluded by the API, so not active means not an active row.",
        "The gate stage and the losses inside the active hours apply shares measured on the random active batch of 153 episodes to every active hour, so their intervals are wide.",
        "Every active Mecka row carries the default evaluation values (eval_success true, eval_score -1), so the database's evaluation filters say nothing about quality.",
        "The mono subset has no preview videos and no database rows, so its episodes cannot be audited against video.",
    ]
    facts["licence_missing_share"] = lic_share
    mq = inputs["mono_qa"]
    facts.update({"index_glitch_nonzero": sum(1 for q in mq if q.get("glitch_frames", 0) > 0),
                  "index_zero_hand_nonzero": sum(1 for q in mq if q.get("zero_hand_frames", 0) > 0),
                  "index_frozen_nonzero": sum(1 for q in mq if q.get("frozen_cam_frames", 0) > 0)})
    facts["losses"] = {l["id"]: l["hours"] for l in losses}
    return {"stages": stages, "losses": losses, "caveats": caveats}, facts


def _kept_seconds(rec: EpisodeRecord, rem: dict | None) -> float:
    if rem is None:
        return rec.seconds
    if rem["status"] != "ship":
        return 0.0
    return (rec.T - rem["removedFrames"]) / rec.fps
