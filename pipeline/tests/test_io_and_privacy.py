"""Unit tests for person-field stripping, padding slicing, privacy assertions, and blinded audit safety."""
from __future__ import annotations

import json

import numpy as np
import pytest
import zarr

from shipgate import audit, export, io


def _write_minimal_zarr(store_path, T: int = 20, pad: int = 10, extra_attrs: dict | None = None):
    g = zarr.open_group(str(store_path), mode="w")
    attrs = {
        "total_frames": T,
        "fps": 30,
        "task_name": "debug",
        "lab": "mecka",
        "intrinsics": {"front_1": [[450.0, 0.0, 320.0, 0.0], [0.0, 450.0, 180.0, 0.0], [0.0, 0.0, 1.0, 0.0]]},
    }
    if extra_attrs:
        attrs.update(extra_attrs)
    g.attrs.update(attrs)
    tot = T + pad
    head = np.zeros((tot, 7), dtype=np.float32)
    head[:T, 3] = 1.0
    head[:T, 0] = np.linspace(0.0, 0.1, T)
    g.create_array("obs_head_pose", data=head)
    for s in ("left", "right"):
        kp = np.zeros((tot, 63), dtype=np.float32)
        kp[:T] = 0.5
        g.create_array(f"{s}.obs_keypoints", data=kp)
        wp = np.zeros((tot, 7), dtype=np.float32)
        wp[:T, :3] = 0.5
        wp[:T, 3] = 1.0
        g.create_array(f"{s}.obs_wrist_pose", data=wp)
        g.create_array(f"{s}.obs_ee_pose", data=wp)


def test_io_strips_person_fields_and_slices_padding(tmp_path):
    secret_op = "secret_operator_99887766"
    secret_uid = "secret_user_id_55443322"
    store = tmp_path / "a1b2c3d4e5f6a1b2c3d4e5f6.zarr"
    _write_minimal_zarr(
        store,
        T=25,
        pad=15,
        extra_attrs={
            "operator": secret_op,
            "user_id": secret_uid,
            "nested": {"worker_id": "secret_worker_112233", "safe": "ok"},
        },
    )
    ep = io.load_episode(store)
    assert ep.T == 25
    assert ep.head.shape == (25, 7)
    assert ep.kp["left"].shape == (25, 21, 3)
    assert ep.pad_zero_rows["left.obs_keypoints"] == 15
    # Person fields are stripped from attrs, while attr_keys retains only key names
    assert "operator" not in ep.attrs
    assert "user_id" not in ep.attrs
    assert "worker_id" not in ep.attrs["nested"]
    assert ep.attrs["nested"]["safe"] == "ok"
    assert "operator" in ep.attr_keys
    assert secret_op in io.SEEN_PERSON_VALUES
    assert secret_uid in io.SEEN_PERSON_VALUES

    # Privacy assertion catches both forbidden keys and seen person values
    with pytest.raises(RuntimeError, match="forbidden keys"):
        obj = {"operator": "anything"}
        export.assert_no_privacy_leak(obj, json.dumps(obj))

    with pytest.raises(RuntimeError, match="seen person-level value"):
        obj = {"caption": f"recorded by {secret_op}"}
        export.assert_no_privacy_leak(obj, json.dumps(obj))

    clean = {"id": ep.id, "frames": ep.T}
    export.assert_no_privacy_leak(clean, json.dumps(clean))


def test_audit_blind_manifest_and_privacy_exclusion(tmp_path):
    cache_dir = tmp_path / "audit_cache"
    frames_dir = cache_dir / "frames"
    frames_dir.mkdir(parents=True)
    for name in ("audit_a001.jpg", "audit_a002.jpg", "audit_a003.jpg"):
        (frames_dir / name).write_bytes(b"\xff\xd8\xff" + name.encode())

    items = [
        {
            "id": "a001", "checkId": "hand_out_of_view", "episodeId": "1" * 24, "frame": 100,
            "kind": "flagged", "side": "left", "images": ["frames/audit_a001.jpg"],
            "image_sha256s": ["sha1"], "question": "Is the left hand visible in this frame?",
            "options": audit.CHECK_OPTIONS["hand_out_of_view"],
            "defectOptions": audit.defect_options_for("hand_out_of_view", "flagged"),
            "guidance": audit.RUBRIC_BY_CHECK["hand_out_of_view"]["guidance"],
        },
        {
            "id": "a002", "checkId": "hand_out_of_view", "episodeId": "2" * 24, "frame": 200,
            "kind": "flagged", "side": "right", "images": ["frames/audit_a002.jpg"],
            "image_sha256s": ["sha2"], "question": "Is the right hand visible in this frame?",
            "options": audit.CHECK_OPTIONS["hand_out_of_view"],
            "defectOptions": audit.defect_options_for("hand_out_of_view", "flagged"),
            "guidance": audit.RUBRIC_BY_CHECK["hand_out_of_view"]["guidance"],
        },
        {
            "id": "a003", "checkId": "hand_out_of_view", "episodeId": "3" * 24, "frame": 300,
            "kind": "control", "side": "left", "images": ["frames/audit_a003.jpg"],
            "image_sha256s": ["sha3"], "question": "Is the left hand visible in this frame?",
            "options": audit.CHECK_OPTIONS["hand_out_of_view"],
            "defectOptions": audit.defect_options_for("hand_out_of_view", "control"),
            "guidance": audit.RUBRIC_BY_CHECK["hand_out_of_view"]["guidance"],
        },
    ]
    (cache_dir / "audit_items_internal.json").write_text(json.dumps({
        "reviewers": audit.REVIEWERS, "rubric": audit.RUBRIC, "design": audit.DESIGN_TEXT, "items": items,
    }), encoding="utf-8")

    # Verify _blind_entry never leaks kind, episodeId, frame, side, or defectOptions
    b = audit._blind_entry(items[0])
    for forbidden in ("kind", "episodeId", "frame", "side", "defectOptions"):
        assert forbidden not in b

    # Pass A marks a002 privacy_ok=False; Pass B marks all privacy_ok=True
    for rid, labels_map in (
        ("gemini-4-neon-a", {
            "a001": ("Not visible", True),
            "a002": ("Not visible", False),
            "a003": ("Fully visible", True),
        }),
        ("gemini-4-neon-b", {
            "a001": ("Not visible", True),
            "a002": ("Not visible", True),
            "a003": ("Fully visible", True),
        }),
    ):
        entries = {}
        for it in items:
            lab, pok = labels_map[it["id"]]
            ck = audit.cache_key(rid, it["question"], it["guidance"], it["options"], it["image_sha256s"])
            entries[ck] = {"id": it["id"], "label": lab, "reason": "ok", "privacy_ok": pok, "privacy_note": ""}
        (cache_dir / f"labels_{rid}.json").write_text(json.dumps(entries), encoding="utf-8")

    audit_set, summaries, info = audit.build_audit_set(cache_dir=cache_dir, allow_missing=False)
    assert info["privacyExcluded"] == 1
    assert info["excludedItemIds"] == ["a002"]
    assert {it["id"] for it in audit_set["items"]} == {"a001", "a003"}

    out_dir = tmp_path / "web_out"
    copied = audit.copy_approved_audit_frames(audit_set, out_dir, cache_dir=cache_dir)
    assert copied == 2
    assert (out_dir / "frames" / "audit_a001.jpg").exists()
    assert not (out_dir / "frames" / "audit_a002.jpg").exists()
    assert (out_dir / "frames" / "audit_a003.jpg").exists()

    s = summaries["hand_out_of_view"]
    assert s["flaggedReviewed"] == 1
    assert s["flaggedConfirmed"] == 1
    assert s["controlsReviewed"] == 1
    assert s["controlsWithDefect"] == 0
    assert s["agreement"]["kappa"] == 1.0
