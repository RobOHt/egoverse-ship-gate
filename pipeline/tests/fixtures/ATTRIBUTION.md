# Golden Test Fixtures Attribution

The three small zarr fixtures in this directory are derived from public EgoVerse dataset episodes
contributed by Mecka AI (mono subset, `processed_v3/mecka/mono_.../`) and are shared under the
**Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)** licence.

- **Original dataset**: EgoVerse (<https://github.com/GaTech-RL2/EgoVerse>)
- **Contributors**: EgoVerse consortium and Mecka AI
- **Licence**: CC BY-SA 4.0 (<https://creativecommons.org/licenses/by-sa/4.0/>)

## Modifications made for regression testing

Each episode was sliced to 300 numeric frames (10 seconds at 30 fps) with 10 trailing zero-padding
rows to verify padding handling, all RGB image arrays were omitted, all person-level attributes
(`operator`, `user_id`, etc.) were stripped, and the six-field `qa` block was recomputed on the
300-frame slice:

- `glitch_6a1c56ba7db78537461545ec.zarr`: episode `6a1c56ba7db78537461545ec`, frames `[1822:2122]`
- `clean_6a118f8400bd52fce52cb904.zarr`: episode `6a118f8400bd52fce52cb904`, frames `[0:300]`
- `wrist_step_6a180e9a890cb02a3e1a6db6.zarr`: episode `6a180e9a890cb02a3e1a6db6`, frames `[2483:2783]`

This demo is independent and is not affiliated with Mecka AI or the EgoVerse consortium.
