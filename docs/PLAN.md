# EgoVerse Ship Gate: build plan

## Purpose

This demo goes with Robin Zhong's application to Mecka AI, for the role "Member of Technical Staff, Evals & Data Quality". The posting is at `C:\Users\robin\Desktop\Personal (Work Mac)\Resume\Mecka AI - Member of Technical Staff Evals and Data Quality\job_posting.md`. The first reader is Mecka's evals lead, Matan Halevy. He built release verdicts for AI agents at Taso Labs and wrote "Hack-Verifiable Environments", a paper that plants detectable exploits in environments so reward hacking can be measured. He values evidence over claims, repeated trials with honest uncertainty, metrics that resist gaming, and published caveats.

The demo is a **ship or no-ship gate for egocentric robot-learning episodes, run on Mecka's own public episodes in the EgoVerse dataset**. It has five parts:
1. It reproduces Mecka's existing QA exactly.
2. It adds the checks that close that QA's blind spots.
3. It gives every check a detection floor from planted defects and a precision from a blinded audit.
4. It accounts for where recorded hours are lost.
5. It makes the ship call on a random batch, with the call's own sampling uncertainty.

All research, numbers and scripts this builds on are in
`C:\Users\robin\Desktop\Personal (Work Mac)\Resume\Mecka AI - Member of Technical Staff Evals and Data Quality\research\` (called RESEARCH below):
- `egoverse-quality-findings.md`, the main source, which you must read in full
- `scripts/egoverse_quality/*.py`, the research code, especially `quality_lib.py`, `episode_metrics.py`, `reproduce_mecka_qa.py`, `extra_checks.py`, `fault_injection*.py`, `worst_active.py`, `workbench_funnel.py`, `registry_check.py`, `video_checks.py`, `camera_motion_check.py` and `render_frames.py`. Its venv lives in `.venv`.
- `data/egoverse/`, which holds the downloaded zarr arrays (`zarr_meta/{sample49,freeform,flagship,mono}`, about 1.4 GB), the registry results, the workbench aggregates, the results tables and the rendered frames
- `product-notes.md`, the hands-on notes

## The story the site tells (home page)

**"Three results that look perfect, and what they hide."**
1. **Hand coverage.** It is 100% on all 440 current and mono episodes. Yet in 47 of them, a hand with full keypoints projects entirely outside the camera image (23 above 1% of frames). Some of these are filled hands, and some are hands covering the lens at the end of a clip.
2. **Mecka's QA.** It reports `zero_hand_frames = 0` on all 6,976 mono episodes. That field cannot fire, because the pipeline fills lost hands. `glitch_frames` ignores the hands, since it reproduces exactly as a head step over 5 cm or 10 degrees.
3. **The EgoVerse validator.** It passes every current episode, yet 20 of 296 (6.8%, 95% CI 4.4% to 10.2%) store one constant placeholder head pose, and 17 are active in the database.

The home page then shows:
- **The ship call.** For the random active batch, 22 of 153 episodes are flagged (14.4%, 9.7% to 20.8%), which is a NO SHIP against a 5% critical-defect spec. The page then shows what the dispositions recover, and the probability that the call flips under resampling.
- **The hours funnel.** About 1,940 h reached the bucket, about 820 h are active, and N h pass the gate.

## Checks

The thresholds are the research values. Keep them unless a test shows a bug, and if you change one, record why in `pipeline/CHANGES.md`.

| id | name | kind | severity | rule (research values) | disposition |
|---|---|---|---|---|---|
| mecka_qa | Mecka's own QA, reproduced | baseline | info | six fields, exact definitions in findings 2.7 | none |
| hand_out_of_view | Hand outside the camera image | gate | critical | a hand with data and no joint inside 640x360 after projection on more than 1% of frames | trim the frames (plus margin), drop the episode if more than 20% |
| placeholder_head_pose | Placeholder head pose | gate | critical | `obs_head_pose` identical on every frame | mark as not an egocentric trajectory, hold from egocentric-action deliveries |
| slam_jump | SLAM jump confirmed in the camera frame | gate | critical | head step above 0.30 m or 30 degrees in one frame, with wrists moving under 3 cm relative to the camera in that frame (calibrate on data, findings 2.5) | split the episode at the jump, or trim the action chunks that span it |
| wrist_teleport | Wrist teleport | gate | critical | wrist step above 0.30 m in one frame | trim |
| skeleton_break | Skeleton break | gate | major | a bone more than 25% and more than 1 cm off its episode median on more than 2% of frames | review |
| derived_streams | Derived stream verifiers | verifier | critical | wrist pose = keypoint 0, ee pose = centroid of joints 0, 5, 9, 13, 17, rotations consistent, and one left wrist convention per dataset | drop (pipeline regression) |
| zero_rows | Zero rows within total_frames | verifier | critical | all-zero rows within `[:total_frames]` only, fixing the repo scanner's padding false alarms | drop |
| jitter | Keypoint jitter | monitor | info | median second difference, per pipeline generation | none |
| idle | Idle candidates | monitor | minor | strict idle spans over 2 s, on more than 20% of frames | review |
| annotations | Annotation coverage | monitor | minor | zero spans, or a single whole-episode span | none |
| metadata | Metadata contract | monitor | minor | `task_name` placeholder ("debug"), missing operator, lab or scene, no `schema_version` | none |

## Statistics

- Use Wilson intervals for rates and Clopper-Pearson for audit precision when n is small. Say which one is used in every interval's `method` field.
- **Ship rule.** Ship when the one-sided Wilson upper bound of the critical-episode rate is at or below `maxCriticalRate` at `confidence`.
- **Decision stability.** Resample the batch with replacement 10,000 times, recompute the decision each time, and report the share of resamples where the decision differs from the observed one.
- **Sample size planning.** For a true rate p and the spec limit, find the smallest n where the expected upper bound clears the limit. Tabulate p at 1%, 2%, 3% and 4%.
- **Agreement.** Use Cohen's kappa between two raters, with a bootstrap CI over items.
- **Planted-defect comparisons.** Use McNemar's exact test on paired outcomes.

## Audit design (blinded)

For each gate check, review up to 30 flagged items plus up to 15 controls. A control is an unflagged frame or episode drawn from the same generation. Shuffle the items and hide the flagged-or-control status from the reviewers.

The reviewers are two vision models run independently through the Claude Code CLI on this laptop, Claude Opus 5.5 and Claude Sonnet 5.5. Run them headless with the Read tool, so they can view the images.

| check | what the reviewer sees | question |
|---|---|---|
| hand_out_of_view | the frame, with the projected skeleton of the hand in question drawn where it lands, plus an edge marker if it falls outside | Is the left/right hand visible in this frame? fully visible / partly visible / not visible / hand covering the lens |
| placeholder_head_pose | two frames 1 s apart | Did the camera move between these frames? |
| slam_jump | the frames just before and just after the jump | Is the view change consistent with the camera moving more than 30 cm, or turning more than 30 degrees, in 1/30 s? |
| skeleton_break | the frame with the skeleton overlay | Does the drawn skeleton follow the hand? |

Record every label and reason. Cache every call on disk by the hash of prompt, images and model, and commit the cache, so the build replays without calling a model.

The site's Audit page lets a person relabel any item. Their labels stay in localStorage, and the page recomputes precision and agreement live.

Be honest about who the reviewers are: "two vision models, not people; every label and reason is published; relabel any item yourself".

Before publishing any frame, run a privacy screen, either with the model reviewer or by inspection. Exclude any frame that shows a face, a screen with readable personal text, or a document. Downscale published frames to at most 640x360, JPEG quality around 80.

## Planted-defect benchmark (frozen, versioned)

This follows the shape of "Hack-Verifiable Environments", whose method "assumes a clean base environment" (its stated limitation). Here that assumption is measured instead.
1. Draw the candidate base episodes: 60 current and 60 mono, with a fixed seed.
2. Run every gate check on the candidates. Report how many were already flagged, remove them, and say so.
3. Plant the defects with the research's injection code. The defects are zero, hold or linear gaps, joint noise, single-frame hand glitches, head jumps, left/right swaps and finger stretches, at the research sizes.
4. Measure recall at a fixed false-alarm budget calibrated on the cleaned base.
5. Compare Mecka's glitch rule with `slam_jump` on the same planted head jumps, using McNemar.
6. Write a manifest of episode ids, seeds, defect parameters and the thresholds used, and record its sha256 in `benchmark.json`. This is "how versions are frozen and compared".

## Deliverables

**Repo** `C:\Users\robin\Desktop\egoverse-ship-gate`, which becomes the public repo RobOHt/egoverse-ship-gate:
- `pipeline/`
  - a Python 3.13 package `shipgate`, with `pyproject.toml`
  - CLI commands `python -m shipgate build --raw <zarr_meta dir> --out web/public/data` and `python -m shipgate audit ...`
  - pytest tests: unit tests on synthetic episodes for every check and statistic, plus golden tests that reproduce Mecka's qa block on small committed fixtures (a few real episodes sliced to about 300 frames, CC BY-SA 4.0, attributed)
  - the spec YAML in `pipeline/spec/`
- `web/`: Vite, React and TypeScript. It fetches `data/*.json` according to `web/src/data/types.ts`, which is the contract, so do not change it without updating both sides. The base path is `/egoverse-ship-gate/`.
- `e2e/`: Playwright tests against a local preview and against the live URL.
- `scripts/ci.sh` (pytest, typecheck, vitest, build, e2e) and `scripts/deploy.sh` (build, then push the `gh-pages` branch).
  - Do **not** add `.github/workflows/*`, because the gh token lacks the workflow scope. Put a copy under `docs/ci/` instead.
- `docs/uat/`: screenshots from the final acceptance pass.
- The README has a screenshot, the live link, what it does, the results, how it was tested, and its limits.
- Licences: MIT for the code. Data and frames derived from EgoVerse are CC BY-SA 4.0, with attribution to the EgoVerse consortium and Mecka AI.

## Rules

- **No operator ids or person-level fields anywhere in the output.** Episode hashes are fine.
- **No credentials in the repo.** The EgoVerse README publishes a read key for the public bucket, but our fetch script must not embed it. Tell users to follow EgoVerse's own setup and pick up the default credentials.
- **Every number on the site is produced by the pipeline.** No hand-typed numbers in the web code except copy that cites a pipeline field.
- **Copy style.** Plain, precise sentences. No em or en dashes in prose, no emojis, no buzzwords, no hype. Use few colons, and none in running prose.
- **Independent demo.** The site says it is not affiliated with Mecka AI or the EgoVerse consortium.
- **Do not commit or push.** The orchestrating agent commits.
