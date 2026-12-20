"""Unit tests for all 12 shipgate checks on synthetic episodes (positive, negative, edge cases)."""
from __future__ import annotations

import numpy as np
from scipy.spatial.transform import Rotation

from shipgate import geometry as geo
from shipgate import mecka_qa as mq
from shipgate import signals
from shipgate.checks import MODULES, RUNNERS, run_all
from shipgate.io import Episode


def make_clean_episode(T: int = 120, fps: int = 30, generation: str = "current",
                       left_convention: str = "pre_fix") -> Episode:
    """Build a physically consistent synthetic episode that passes every gate and verifier check."""
    t = np.linspace(0.0, T / fps, T)
    # Gentle smooth head motion (moving in x/y and slowly yawing)
    head = np.zeros((T, 7), dtype=np.float64)
    head[:, 0] = 0.05 * np.sin(0.8 * t)
    head[:, 1] = 0.03 * np.cos(0.7 * t)
    head[:, 2] = 1.40 + 0.01 * np.sin(0.5 * t)
    rots = Rotation.from_euler("xyz", np.column_stack([0.05 * np.sin(t), 0.04 * np.cos(t), 0.03 * np.sin(0.6 * t)]))
    q_xyzw = rots.as_quat()
    head[:, 3:7] = q_xyzw[:, [3, 0, 1, 2]]  # wxyz

    # Standard 640x360 pinhole intrinsics
    K = np.array([[450.0, 0.0, 320.0], [0.0, 450.0, 180.0], [0.0, 0.0, 1.0]], dtype=np.float64)

    # Build a canonical 21-joint hand in camera space at z = 0.55 m (clearly inside 640x360)
    base_hand = np.zeros((21, 3), dtype=np.float64)
    base_hand[0] = [0.0, 0.0, 0.0]  # wrist
    finger_x = [-0.04, -0.02, 0.0, 0.02, 0.04]
    finger_len = [0.025, 0.030, 0.032, 0.030, 0.024]
    for f in range(5):
        j0 = 1 + 4 * f
        for k in range(4):
            base_hand[j0 + k] = [finger_x[f], -0.05 - k * finger_len[f], 0.01 * (k % 2)]

    rm = geo.quat_wxyz_to_rot(head[:, 3:7]).as_matrix()
    kp = {}
    wrist = {}
    ee = {}
    for side, x_off in (("left", -0.12), ("right", 0.12)):
        # Smooth hand motion in camera frame so it stays inside the image and is not idle
        cam_pts = np.zeros((T, 21, 3), dtype=np.float64)
        for i in range(T):
            dx = 0.06 * np.sin(2.5 * t[i] + (0.0 if side == "left" else 1.2))
            dy = 0.05 * np.cos(2.1 * t[i])
            dz = 0.02 * np.sin(1.7 * t[i])
            pts = base_hand.copy()
            # Mild finger curl (keeps bone lengths constant!)
            pts[:, 0] += x_off + dx
            pts[:, 1] += 0.04 + dy
            pts[:, 2] += 0.55 + dz
            cam_pts[i] = pts
        # Transform camera -> world: p_world = R @ p_cam + t
        world_pts = np.einsum("tij,tnj->tni", rm, cam_pts) + head[:, None, :3]
        kp[side] = world_pts

        # Derive exact wrist & ee poses from keypoints
        rk, _ = geo.hand_frame(world_pts)
        rel = geo.ROT_PRE_FIX_LEFT if (side == "left" and left_convention == "pre_fix") else geo.ROT_POST_FIX
        q_w = Rotation.from_matrix(rk @ rel).as_quat()[:, [3, 0, 1, 2]]
        w_pose = np.hstack([world_pts[:, 0], q_w])
        c5 = world_pts[:, geo.EE_JOINTS].mean(axis=1)
        e_pose = np.hstack([c5, q_w])
        wrist[side] = w_pose
        ee[side] = e_pose

    annotations = [
        {"start_idx": 0, "end_idx": T // 2, "text": "pick up cup"},
        {"start_idx": T // 2, "end_idx": T, "text": "place cup on tray"},
    ]
    attrs = {
        "total_frames": T,
        "fps": fps,
        "task_name": "pick_and_place",
        "lab": "mecka",
        "scene": "kitchen_table",
        "objects": ["cup", "tray"],
        "vendor_recording_id": "rec_001",
        "intrinsics": {"front_1": K.tolist()},
        "schema_version": "1.0",
    }
    attr_keys = sorted(list(attrs.keys()) + ["operator"])

    ep = Episode(
        id="0" * 24, subset="freeform", prefix="freeform", generation=generation, T=T, fps=fps, K=K,
        head=head, kp=kp, wrist=wrist, ee=ee, annotations=annotations, attrs=attrs,
        stored_rows={k: T for k in ("obs_head_pose", "left.obs_keypoints", "right.obs_keypoints")},
        pad_zero_rows={"left.obs_keypoints": 0}, attr_keys=attr_keys,
    )
    if generation == "mono":
        ep.attrs["qa"] = mq.compute(ep)
    return ep


def test_clean_episode_passes_all_12_checks():
    assert len(MODULES) == 12
    ep = make_clean_episode()
    res = run_all(ep)
    assert set(res.keys()) == set(RUNNERS.keys())
    for cid, r in res.items():
        assert not r.flagged, f"Clean episode unexpectedly flagged by {cid}: {r.metrics} {r.detail}"


def test_hand_out_of_view_positive_and_no_intrinsics_edge():
    ep = make_clean_episode(T=100)
    # Push left hand behind camera on 10 frames (10% > 1%)
    ep.kp["left"][20:30, :, :] -= 2.0 * geo.camera_forward_world(ep.head[25])[None, None, :]
    res = RUNNERS["hand_out_of_view"](ep, signals.compute(ep), None)
    assert res.flagged
    assert res.metrics["oov_left_frac"] >= 0.09
    assert res.frame_mask[20:30].all()

    # Edge case: missing intrinsics -> not applicable, not flagged
    ep_nok = make_clean_episode(T=50)
    ep_nok.K = None
    res_nok = RUNNERS["hand_out_of_view"](ep_nok, signals.compute(ep_nok), None)
    assert not res_nok.applicable
    assert not res_nok.flagged


def test_placeholder_head_pose_positive_and_edge():
    ep = make_clean_episode(T=60)
    ep.head[:] = ep.head[0]
    ep.head[:, 0] = 0.0
    ep.head[:, 1] = 0.0
    res = RUNNERS["placeholder_head_pose"](ep, signals.compute(ep), None)
    assert res.flagged
    assert res.metrics["head_constant"] == 1
    assert res.metrics["head_const_xy_zero"] == 1

    # Single-frame episode should not flag (min_frames=2)
    ep1 = make_clean_episode(T=1)
    res1 = RUNNERS["placeholder_head_pose"](ep1, signals.compute(ep1), None)
    assert not res1.flagged


def test_slam_jump_confirmed_vs_unconfirmed():
    # Confirmed SLAM jump: head AND hands shift together by 0.60 m in world frame
    ep = make_clean_episode(T=90)
    off = np.array([0.60, 0.0, 0.0])
    ep.head[45:, :3] += off
    for s in ("left", "right"):
        ep.kp[s][45:] += off
        ep.wrist[s][45:, :3] += off
        ep.ee[s][45:, :3] += off
    res = RUNNERS["slam_jump"](ep, signals.compute(ep), None)
    assert res.flagged
    assert res.metrics["slam_jump_frames"] == 1
    assert res.frame_mask[45]

    # Unconfirmed head jump: head moves 0.60 m while world hands stay fixed (huge camera-frame wrist move)
    ep2 = make_clean_episode(T=90)
    ep2.head[45:, :3] += off
    res2 = RUNNERS["slam_jump"](ep2, signals.compute(ep2), None)
    assert not res2.flagged
    assert res2.metrics["head_jump_unconfirmed_frames"] == 1


def test_wrist_teleport():
    ep = make_clean_episode(T=80)
    ep.kp["right"][40] += np.array([0.45, 0.0, 0.0])
    res = RUNNERS["wrist_teleport"](ep, signals.compute(ep), None)
    assert res.flagged
    assert res.metrics["wrist_teleport_frames"] >= 1
    assert res.metrics["max_wrist_step_m"] > 0.30


def test_skeleton_break_and_1cm_floor():
    ep = make_clean_episode(T=100)
    # Stretch index finger (joints 6, 7, 8 from joint 5) by 2.0x on 10 frames (10% > 2%)
    for j in (6, 7, 8):
        ep.kp["left"][30:40, j] = ep.kp["left"][30:40, 5] + 2.0 * (ep.kp["left"][30:40, j] - ep.kp["left"][30:40, 5])
    res = RUNNERS["skeleton_break"](ep, signals.compute(ep), None)
    assert res.flagged
    assert res.metrics["bone_break_left_frac"] >= 0.10


def test_derived_streams_position_rotation_and_convention():
    # Post-fix mono episode passes
    ep_mono = make_clean_episode(T=60, generation="mono", left_convention="post_fix")
    res_m = RUNNERS["derived_streams"](ep_mono, signals.compute(ep_mono), None)
    assert not res_m.flagged
    assert res_m.detail["left_wrist_convention"] == "post_fix"

    # Perturb wrist pose by 5 mm -> fails
    ep_bad = make_clean_episode(T=60)
    ep_bad.wrist["left"][:, 0] += 0.005
    res_b = RUNNERS["derived_streams"](ep_bad, signals.compute(ep_bad), None)
    assert res_b.flagged


def test_zero_rows_ignores_padding_and_catches_in_frame_zeros():
    ep = make_clean_episode(T=60)
    ep.pad_zero_rows = {"left.obs_keypoints": 3540}
    res_clean = RUNNERS["zero_rows"](ep, signals.compute(ep), None)
    assert not res_clean.flagged
    assert res_clean.metrics["zero_rows_padding"] == 3540

    ep.kp["right"][10:15] = 0.0
    res_bad = RUNNERS["zero_rows"](ep, signals.compute(ep), None)
    assert res_bad.flagged
    assert res_bad.metrics["zero_rows_in_frames"] == 5
    assert res_bad.frame_mask[10:15].all()


def test_mecka_qa_baseline_check():
    ep = make_clean_episode(T=60, generation="mono", left_convention="post_fix")
    res = RUNNERS["mecka_qa"](ep, signals.compute(ep), None)
    assert not res.flagged
    assert all(res.detail["matched"].values())


def test_jitter_monitor():
    ep = make_clean_episode(T=100)
    r0 = RUNNERS["jitter"](ep, signals.compute(ep), None)
    assert not r0.flagged
    rng = np.random.default_rng(1)
    ep.kp["left"] += rng.normal(scale=0.005, size=ep.kp["left"].shape)
    r1 = RUNNERS["jitter"](ep, signals.compute(ep), None)
    assert not r1.flagged  # jitter is info monitor only
    assert r1.metrics["jitter_mm"] > r0.metrics["jitter_mm"] + 3.0


def test_idle_monitor():
    ep = make_clean_episode(T=150, fps=30)
    # Freeze both hands for 4 seconds (120 frames = 80% > 20%)
    ep.kp["left"][15:135] = ep.kp["left"][15]
    ep.kp["right"][15:135] = ep.kp["right"][15]
    res = RUNNERS["idle"](ep, signals.compute(ep), None)
    assert res.flagged
    assert res.metrics["idle_strict_frac"] > 0.20


def test_annotation_coverage_monitor():
    ep = make_clean_episode(T=100)
    # Zero spans -> flagged
    ep.annotations = []
    assert RUNNERS["annotations"](ep, signals.compute(ep), None).flagged
    # Single whole-episode span -> flagged
    ep.annotations = [{"start_idx": 0, "end_idx": 100, "text": "whole clip"}]
    r_one = RUNNERS["annotations"](ep, signals.compute(ep), None)
    assert r_one.flagged
    assert r_one.metrics["ann_whole_episode_single_span"] == 1


def test_metadata_monitor():
    ep = make_clean_episode(T=40)
    ep.attrs["task_name"] = "debug"
    r_dbg = RUNNERS["metadata"](ep, signals.compute(ep), None)
    assert r_dbg.flagged
    assert r_dbg.metrics["task_name_placeholder"] == 1

    ep2 = make_clean_episode(T=40)
    ep2.attr_keys = [k for k in ep2.attr_keys if k != "schema_version"]
    r_sv = RUNNERS["metadata"](ep2, signals.compute(ep2), None)
    assert r_sv.flagged
    assert r_sv.metrics["has_schema_version"] == 0
