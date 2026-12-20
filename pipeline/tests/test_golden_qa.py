"""Golden tests reproducing Mecka's qa block on 300-frame sliced real mono fixtures."""
from __future__ import annotations

import json
from pathlib import Path

from shipgate import analyze, export, io, mecka_qa

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"


def test_golden_fixtures_reproduce_mecka_qa_and_strip_person_fields():
    manifest_path = FIXTURES_DIR / "manifest.json"
    assert manifest_path.exists(), "Golden fixture manifest missing"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert len(manifest) == 3

    pairs = []
    by_label = {}
    for entry in manifest:
        store = FIXTURES_DIR / entry["store"]
        assert store.exists(), f"Missing fixture store {store}"
        # Verify raw zarr.json contains zero person-level keys
        raw_meta = (store / "zarr.json").read_text(encoding="utf-8")
        meta_obj = json.loads(raw_meta)
        export.assert_no_privacy_leak(meta_obj, raw_meta, label=entry["store"])

        ep = io.load_episode(store, subset="mono", prefix="mono")
        assert ep.T == 300
        assert ep.generation == "mono"
        assert ep.pad_zero_rows["left.obs_keypoints"] == 10
        assert ep.qa is not None

        computed = mecka_qa.compute(ep)
        for field in mecka_qa.FIELDS:
            assert mecka_qa.matches(computed[field], ep.qa[field]), (
                f"{entry['store']} field {field}: computed {computed[field]} vs stored {ep.qa[field]}"
            )
            assert mecka_qa.matches(computed[field], entry["qa"][field])

        pairs.append((ep.qa, computed))
        rec = analyze.analyze_episode(ep)
        assert "zero_rows" not in rec.flags  # 10 trailing padding rows must not trigger zero_rows
        by_label[entry["label"]] = (ep, rec)

    rep = mecka_qa.reproduce(pairs)
    for row in rep:
        assert row["matched"] == 3, f"Field {row['field']} did not match all 3 fixtures"
        assert row["maxAbsDiff"] <= 1e-9

    # Verify each fixture exercises its intended regime
    assert by_label["glitch"][0].qa["glitch_frames"] > 0
    assert by_label["clean"][0].qa["glitch_frames"] == 0
    assert by_label["clean"][1].flags == []
    assert by_label["wrist_step"][0].qa["max_wrist_step_m"] > 0.30
    assert "wrist_teleport" in by_label["wrist_step"][1].flags
