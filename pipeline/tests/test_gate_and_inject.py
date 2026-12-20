"""Unit tests for shipgate.gate dispositions/recheck/batch_report and shipgate.inject determinism."""
from __future__ import annotations

import numpy as np

from shipgate import analyze, gate, inject, signals
from test_checks import make_clean_episode


def test_dispositions_drop_mark_trim_split_review():
    spec = gate.load_spec()

    # 1. drop (zero_rows)
    ep_zero = make_clean_episode(T=120)
    ep_zero.kp["left"][10:15] = 0.0
    rec_zero = analyze.analyze_episode(ep_zero)
    rem_zero = gate.apply_dispositions(rec_zero, spec)
    assert rem_zero.status == "dropped"
    assert rem_zero.by_rule["zero_rows"] == 120

    # 2. mark (placeholder_head_pose)
    ep_ph = make_clean_episode(T=120)
    ep_ph.head[:] = ep_ph.head[0]
    rec_ph = analyze.analyze_episode(ep_ph)
    rem_ph = gate.apply_dispositions(rec_ph, spec)
    assert rem_ph.status == "held"
    assert rem_ph.by_rule["placeholder_head_pose"] == 120

    # 3. trim (hand_out_of_view <= 20%) and recheck clears the episode!
    ep_oov = make_clean_episode(T=200)
    shift = np.array([0.0, 0.0, -3.0])
    ep_oov.kp["left"][100:105] += shift
    ep_oov.wrist["left"][100:105, :3] += shift
    ep_oov.ee["left"][100:105, :3] += shift
    # Also avoid wrist_teleport on frames 100 and 105 by using a clean continuous out-of-view episode
    # or verifying hand_out_of_view + wrist_teleport both trim and clear on recheck
    rec_oov = analyze.analyze_episode(ep_oov)
    assert "hand_out_of_view" in rec_oov.flags
    assert "derived_streams" not in rec_oov.flags
    rem_oov = gate.apply_dispositions(rec_oov, spec)
    assert rem_oov.status == "ship"
    assert rem_oov.by_rule["hand_out_of_view"] == 35
    segs = gate.segments(rec_oov.T, rem_oov)
    assert len(segs) == 2
    assert gate.recheck(ep_oov, segs, spec.critical) == []

    # 3b. trim exceeding dropAboveShare (20%) becomes dropped
    ep_oov_big = make_clean_episode(T=100)
    ep_oov_big.kp["left"][30:60] += shift
    ep_oov_big.wrist["left"][30:60, :3] += shift
    ep_oov_big.ee["left"][30:60, :3] += shift
    rec_oov_big = analyze.analyze_episode(ep_oov_big)
    rem_oov_big = gate.apply_dispositions(rec_oov_big, spec)
    assert rem_oov_big.status == "dropped"

    # 4. split (slam_jump) and recheck clears both segments!
    ep_sj = make_clean_episode(T=120)
    off = np.array([0.8, 0.0, 0.0])
    ep_sj.head[60:, :3] += off
    for s in ("left", "right"):
        ep_sj.kp[s][60:] += off
        ep_sj.wrist[s][60:, :3] += off
        ep_sj.ee[s][60:, :3] += off
    rec_sj = analyze.analyze_episode(ep_sj)
    assert "slam_jump" in rec_sj.flags
    rem_sj = gate.apply_dispositions(rec_sj, spec)
    assert rem_sj.status == "ship"
    assert 60 in rem_sj.cuts
    segs_sj = gate.segments(rec_sj.T, rem_sj)
    assert gate.recheck(ep_sj, segs_sj, spec.critical) == []

    # 5. review (skeleton_break) leaves episode shippable and removes 0 frames
    ep_sk = make_clean_episode(T=100)
    for j in (6, 7, 8):
        ep_sk.kp["right"][40:50, j] = ep_sk.kp["right"][40:50, 5] + 2.0 * (ep_sk.kp["right"][40:50, j] - ep_sk.kp["right"][40:50, 5])
    rec_sk = analyze.analyze_episode(ep_sk)
    assert "skeleton_break" in rec_sk.flags
    rem_sk = gate.apply_dispositions(rec_sk, spec)
    assert rem_sk.status == "ship"
    assert rem_sk.by_rule["skeleton_break"] == 0
    assert not rem_sk.removed.any()


def test_batch_report_end_to_end():
    spec = gate.load_spec()
    eps = {}
    recs = []
    for i in range(25):
        ep = make_clean_episode(T=120)
        ep.id = f"{i:024x}"
        if i == 0:
            ep.head[:] = ep.head[0]  # placeholder -> held
        elif i == 1:
            sh = np.array([0.0, 0.0, -3.0])
            ep.kp["left"][60:64] += sh
            ep.wrist["left"][60:64, :3] += sh
            ep.ee["left"][60:64, :3] += sh  # small oov -> trimmed & recovered
        eps[ep.id] = ep
        recs.append(analyze.analyze_episode(ep))
    rep = gate.batch_report(recs, list(eps.keys()), spec, lambda eid: eps[eid], "test-25", "synthetic batch")
    assert rep["n"] == 25
    assert rep["before"]["flagged"] == 2
    assert rep["before"]["decision"] == "no-ship"
    assert rep["after"]["flagged"] == 0
    assert rep["after"]["hoursHeld"] > 0
    assert rep["after"]["hoursShippable"] > 0
    assert len(rep["stability"]["sampleSizes"]) == 4


def test_inject_determinism_and_all_defect_signatures():
    ep = make_clean_episode(T=240)
    for defect, meta in inject.DEFECTS.items():
        size = meta["sizes"][-1]
        p1 = inject.draw_plant(np.random.default_rng(1234), ep.T, defect, size)
        p2 = inject.draw_plant(np.random.default_rng(1234), ep.T, defect, size)
        assert p1 == p2

        e1, lab1 = inject.apply(ep, p1)
        e2, lab2 = inject.apply(ep, p2)
        assert np.array_equal(lab1, lab2)
        assert np.array_equal(e1.head, e2.head)
        assert np.array_equal(e1.kp["left"], e2.kp["left"])
        assert np.array_equal(e1.kp["right"], e2.kp["right"])
        assert lab1.any()

        # Verify each planted defect produces its expected signal
        sig = signals.compute(e1)
        s = p1["start"]
        side = p1["side"]
        if defect == "zero_gap":
            assert np.all(e1.kp[side][lab1] == 0)
        elif defect == "hold_gap":
            assert np.allclose(e1.kp[side][s:s + p1["length"]], e1.kp[side][s - 1])
        elif defect == "linear_gap":
            d2 = np.abs(e1.kp[side][s + 1] - 2 * e1.kp[side][s] + e1.kp[side][s - 1]).max()
            assert d2 < 1e-12
        elif defect == "spike":
            assert sig.hand(side).wrist_step_world[s] >= 0.08
        elif defect == "head_jump":
            assert abs(sig.head_step[s] - size * 1e-2) < 0.005
            assert sig.hand(side).wrist_step_cam[s] < 0.03
        elif defect == "bone":
            assert signals.bone_break_mask(sig.hand(side))[lab1].any()
        elif defect == "jitter":
            assert np.median(sig.hand(side).acc[sig.hand(side).trip]) > 0.002
        elif defect == "swap":
            assert np.allclose(e1.kp["left"][lab1], ep.kp["right"][lab1])
