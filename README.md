# EgoVerse Ship Gate

Live demo at https://roboht.github.io/egoverse-ship-gate/

![EgoVerse Ship Gate report screenshot](docs/uat/01-home.png)

EgoVerse Ship Gate is a ship or no-ship quality gate for egocentric robot-learning episodes, run on 493 of Mecka's public episodes in the EgoVerse dataset (296 current, 144 mono, and 53 legacy). This project is an independent demonstration and is not affiliated with Mecka AI or the EgoVerse consortium.

## What it does

1. Reproduces all 6 fields of Mecka's stored `zarr.attrs["qa"]` block on 144 of 144 mono episodes within floating-point tolerance (`0` max absolute difference on 5 fields and `2.8e-14` on `max_cam_rot_deg`).
2. Adds 11 gate, verifier, and monitor checks that cover blind spots in existing QA, including camera-projected hand visibility, constant placeholder head poses, camera-frame confirmed SLAM jumps, wrist teleports, bone length constancy, and derived stream verification.
3. Measures detection floors on a frozen planted-defect benchmark (`planted-v1`, seed `20261218`) after removing pre-existing flagged episodes from the candidate base, and compares Mecka's glitch rule against `slam_jump` with paired McNemar exact tests.
4. Publishes a blinded visual audit across 112 privacy-screened items reviewed by two independent multimodal passes of Gemini 4 Neon, with an interactive Audit workspace where any visitor can relabel items blindly in browser storage and recompute Clopper-Pearson precision and Cohen's kappa live.
5. Accounts for where recorded hours drop from bucket upload to gate-passing deliveries, and makes a ship or no-ship call on a random active batch of 153 episodes with one-sided Wilson bounds, disposition recovery, bootstrap stability, and sample-size planning.

## Key results from the published run

| Measure | Result |
|---|---|
| Hand tracking coverage vs projection | 100% non-zero hand rows on all 440 current and mono episodes, yet 47 of 440 have a hand projecting outside the 640x360 image (23 above 1% of frames) |
| Mecka QA `zero_hand_frames` | 0 on all 6,976 mono episodes because lost hands are filled; `glitch_frames` ignores the hands |
| EgoVerse validator vs head pose | Passes all 296 current episodes, yet 20 of 296 (6.8%, 95% Wilson CI 4.4% to 10.2%) store one constant placeholder head pose and 17 are active in the database |
| Random active batch before dispositions | 17 of 153 flagged by a critical rule (11.1%, 95% Wilson CI 7.1% to 17.1%, one-sided 95% upper bound 16.0%), decision **No ship** against a 5% limit |
| Random active batch after dispositions | 0 remaining critical failures, one-sided 95% upper bound 1.9%, decision **Ship**, keeping 2.87 h of 3.13 h (91.6%) and holding 0.26 h, with 0% bootstrap flip rate over 10,000 resamples |
| Recorded hours funnel | 1,830 h reached bucket (102,068 unique recordings), 1,589 h processed (93,470 episodes), 798 h active in database (41,617 rows), 731 h (692 to 765 h) pass the gate after dispositions |
| Planted-defect base cleaning | 9 of 60 current candidates and 8 of 60 mono candidates were already flagged before planting and removed, leaving 51 current and 52 mono clean base episodes |

## Repository layout

- `pipeline/` Python 3.13 package `shipgate`, ship spec YAML (`pipeline/spec/`), unit and golden QA reproduction tests (`pipeline/tests/`), and frozen benchmark and audit caches.
- `web/` Vite, React, and TypeScript single-page app that loads `web/public/data/*.json` and validates every file at runtime against `web/src/data/types.ts`.
- `e2e/` Playwright end-to-end test suite against local preview or `E2E_BASE_URL`.
- `scripts/` Verification (`ci.sh`) and `gh-pages` deployment (`deploy.sh`) scripts.
- `docs/` Build plan (`PLAN.md`), reference CI workflow (`docs/ci/ci.yml`), and UAT screenshots (`docs/uat/`).

## Reproducing the pipeline and site

No bucket credentials are stored in this repository. To fetch raw EgoVerse episodes, follow the official EgoVerse setup instructions in `GaTech-RL2/EgoVerse` so your environment provides the public read credentials, then run the pipeline against your local `zarr_meta` directory.

```bash
# 1. Python pipeline tests and rebuild (optional if using published JSON in web/public/data)
cd pipeline
python -m venv .venv
source .venv/bin/activate
pip install -e ".[test]"
pytest
python -m shipgate build --raw /path/to/zarr_meta --out ../web/public/data

# 2. Web app checks, build, and E2E verification
cd ..
npm ci
npm run typecheck
npm test
npm run build
npm run e2e
```

To verify a deployed build, pass `E2E_BASE_URL` when running Playwright.

```bash
E2E_BASE_URL="https://roboht.github.io/egoverse-ship-gate/" npm run e2e
```

## How it was tested

- Python unit tests on synthetic episodes for every check and statistic, plus golden tests reproducing Mecka's stored `qa` block on committed real episode slices (`pytest`).
- TypeScript strict type checking across both `web/` and `e2e/` (`npm run typecheck`).
- Vitest unit tests on statistical functions (`wilson`, `clopperPearson`, `cohenKappa`, `mcnemarExact`, ship threshold, flip probability, sample-size planner) and full data contract validation checking every published JSON file, all 141 episode detail files, cross-file references, image existence on disk, and absence of operator-ID fields (`npm test`).
- Playwright Chromium end-to-end suite verifying every route, zero console or page errors, zero 4xx or 5xx responses, zero broken images, chart-to-table toggles, episode filter synchronization, blinded audit relabeling with `localStorage` persistence, and live spec sensitivity updates (`npm run e2e`).

## Honest limits

- The blinded audit reviewers are two independent passes of Gemini 4 Neon, not human annotators. Same-model test-retest kappa is an upper bound on cross-model or human agreement, so every image, label, and reason is published for live relabeling.
- Funnel hour extrapolations inside active episodes rely on the 153-episode random active batch and carry wide bootstrap confidence intervals.
- The mono subset has no preview videos and no active database rows, so its episodes cannot be visually audited against video.
- The planted-defect benchmark injects one defect family on one hand at a time and does not evaluate compound failures or learned trajectory infill.
- No operator IDs or person-level fields are read or exported, and every published frame is downscaled and privacy-screened.

## Attribution and licences

Original code in this repository is licensed under the MIT licence. Episode data, fixtures, and frames derived from EgoVerse are licensed under Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0), with attribution to the EgoVerse consortium and Mecka AI. See [LICENSE](LICENSE).
