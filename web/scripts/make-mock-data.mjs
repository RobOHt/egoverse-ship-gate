#!/usr/bin/env node
/**
 * Writes web/mock-data/: contract-shaped JSON plus SVG stand-in frames, so the app can run
 * before the pipeline has produced web/public/data. Deterministic (seeded).
 *
 * The shapes and magnitudes follow the research findings (493 episodes, 22 of 153 flagged in
 * the random active batch, and so on), but every file here is MOCK DATA. Real numbers come only
 * from `python -m shipgate build`. Intervals are computed with the app's own stats module.
 *
 *   node --experimental-strip-types web/scripts/make-mock-data.mjs
 */
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  clopperPearson,
  decide,
  flipProbabilityBootstrap,
  kappaWithBootstrap,
  mcnemarExact,
  mulberry32,
  sampleSizeFor,
  wilson,
} from "../src/lib/stats.ts";

const OUT = fileURLToPath(new URL("../mock-data/", import.meta.url));
const FPS = 30;
const rand = mulberry32(20261218);
const uniform = (a, b) => a + (b - a) * rand();
const randInt = (a, b) => a + Math.floor(rand() * (b - a + 1));
const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const gauss = () => {
  const u = Math.max(1e-12, rand());
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
function shuffle(arr, r = rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ------------------------------------------------------------------------------------------ */
/* Episode ids                                                                                */
/* ------------------------------------------------------------------------------------------ */

const usedIds = new Set();
/** ObjectId-like hash: 8 hex timestamp chars, then 16 random hex chars. */
function makeId(tsLow, tsHigh) {
  for (;;) {
    const ts = Math.floor(uniform(tsLow, tsHigh)).toString(16).padStart(8, "0");
    let rest = "";
    for (let i = 0; i < 16; i++) rest += Math.floor(rand() * 16).toString(16);
    const id = ts + rest;
    if (!usedIds.has(id)) {
      usedIds.add(id);
      return id;
    }
  }
}
const TS = {
  // Nov 2025 to Mar 2026 for current, Sep to Nov 2025 for legacy, Jun to Jul 2026 for mono
  current: [0x692e0000, 0x69bb0000],
  legacy: [0x6900_0000, 0x6922_0000],
  mono: [0x6a10_0000, 0x6a70_0000],
};
const named = (id) => {
  usedIds.add(id);
  return id;
};

/* ------------------------------------------------------------------------------------------ */
/* Episodes                                                                                   */
/* ------------------------------------------------------------------------------------------ */

const FREEFORM_TASKS = [
  "organizing_snacks",
  "shaping_dough",
  "folding_towels",
  "threading_beads",
  "sorting_screws",
  "wiping_counter",
  "packing_groceries",
  "assembling_boxes",
  "picking_foam_numbers",
  "stacking_cups",
  "sorting_laundry",
  "plating_food",
  "labeling_jars",
  "restocking_shelf",
];
const FLAGSHIP_TASKS = ["pick_place_bottle", "open_drawer", "pour_cup", "fold_cloth", "place_in_bin", "wipe_plate"];

const episodes = [];

function addEpisode(e) {
  const row = {
    id: e.id,
    prefix: e.prefix,
    generation: e.generation,
    active: e.active,
    sampleGroup: e.sampleGroup,
    inRandomActiveBatch: !!e.inBatch,
    frames: e.frames,
    seconds: round(e.frames / FPS, 2),
    task: null,
    license: null,
    flags: [...(e.flags ?? [])],
    monitors: [...(e.monitors ?? [])],
    metrics: {},
    meckaQa: null,
    hasDetail: false,
    explorerUrl: null,
    _: e, // generator-only extras, stripped before writing
  };
  if (row.active) {
    row.task = e.task ?? (e.prefix === "flagship" ? FLAGSHIP_TASKS[randInt(0, FLAGSHIP_TASKS.length - 1)] : FREEFORM_TASKS[randInt(0, FREEFORM_TASKS.length - 1)]);
    row.license = rand() < 0.73 ? "CC BY-SA 4.0" : null;
    row.explorerUrl = `https://partners.mecka.ai/egoverse?search=${row.id}#explorer`;
  }
  episodes.push(row);
  return row;
}

const freeformFrames = () => randInt(1795, 3600);
const flagshipFrames = () => randInt(84, 620);

// --- sample49: 49 active current episodes (37 freeform, 12 flagship) -------------------------
{
  const g = { generation: "current", active: true, sampleGroup: "sample49" };
  const ff = [
    { id: named("696bc9032c7243cd72c85139"), frames: 3223, flags: ["placeholder_head_pose"], task: "shaping_dough" },
    { id: named("69ba00995ce896083ab0d6fe"), frames: 2759, flags: ["placeholder_head_pose"] },
    { id: named("69b4b403d99f32c1d5332249"), frames: 2399, flags: ["placeholder_head_pose"] },
    { id: named("69b3430d911a770c69a48f3b"), frames: 2159, flags: ["placeholder_head_pose"] },
    { id: makeId(...TS.current), frames: freeformFrames(), flags: ["placeholder_head_pose"] },
    { id: named("69b92dedfe5dea81e8054629"), frames: 2695, flags: ["hand_out_of_view"], oov: 0.01 },
    { id: named("69b1c3cf47ea4996a92d68d9"), frames: 1795, flags: ["skeleton_break"], bone: 0.0345 },
    { id: named("696e88c5f30588a493c07e62"), frames: 2986, monitors: ["idle"], idle: 0.3148, task: "picking_foam_numbers" },
    { id: named("69b4bee26e1591125967e8aa"), frames: 2544, monitors: ["idle"], idle: 0.3192 },
    { id: named("69b4adc6f0f8027b635c76f4"), frames: 2399, monitors: ["idle"], idle: 0.2001 },
    { id: named("69b4ebb6e51948e7b02d9f3f"), frames: 2470, task: "threading_beads", idle: 0.12 },
  ];
  while (ff.length < 37) ff.push({ id: makeId(...TS.current), frames: freeformFrames() });
  for (const e of ff) addEpisode({ ...g, prefix: "freeform", ...e });
  const fl = [
    { id: named("692ee7dbef7557106e6c4beb"), frames: 235, flags: ["hand_out_of_view"], oov: 0.0936 },
    { id: named("692ea8122fa9ba56c08f818c"), frames: 107, flags: ["hand_out_of_view", "skeleton_break"], oov: 0.0374, bone: 0.0748, lensCover: true },
    { id: named("692ea306dbc4294a49cc7226"), frames: 128, flags: ["skeleton_break"], bone: 0.0547, oov: 0.0078, lensCover: true },
  ];
  while (fl.length < 12) fl.push({ id: makeId(...TS.current), frames: flagshipFrames() });
  for (const e of fl) addEpisode({ ...g, prefix: "flagship", ...e });
}

// --- random_freeform: 197 current (132 active) + 3 legacy -------------------------------------
{
  const active = [
    { id: named("696bc3982a9a68766920de00"), frames: 3583, flags: ["placeholder_head_pose"], monitors: ["idle"], idle: 0.3182 },
    { id: named("696dd11f4d2f71b8d51ea3d9"), frames: 2983, flags: ["placeholder_head_pose"] },
    { id: named("69b546a4ffbcef2361fd4555"), frames: 2699, flags: ["placeholder_head_pose"] },
    { id: named("69b51087cf7413b53d1929cf"), frames: 2695, flags: ["placeholder_head_pose"] },
    { id: named("69b5909aacb24cf31692ea07"), frames: 2695, flags: ["placeholder_head_pose"] },
    { id: named("69b4aa4d2127166166f18bc1"), frames: 2399, flags: ["placeholder_head_pose"] },
    { id: named("69b49bf4827f8909e882675a"), frames: 2251, flags: ["placeholder_head_pose"] },
    { id: named("69b2711a7f8ad153dc9a6a33"), frames: 2095, flags: ["placeholder_head_pose"] },
    ...Array.from({ length: 4 }, () => ({ id: makeId(...TS.current), frames: freeformFrames(), flags: ["placeholder_head_pose"] })),
    { id: named("69b5336c9e5d189b4aae8437"), frames: 2666, flags: ["slam_jump", "wrist_teleport"], task: "organizing_snacks", slam: true },
    { id: named("696ce820c14d3f6041dd6aeb"), frames: 3583, flags: ["hand_out_of_view", "skeleton_break"], oov: 0.0103, bone: 0.0237 },
    { id: named("69716a85a3492b577d5cab5a"), frames: 3556, flags: ["hand_out_of_view"], oov: 0.0484, oovRun: 5.7 },
    { id: named("6970ea1340dfe8ecedbf84bf"), frames: 2986, flags: ["hand_out_of_view", "skeleton_break"], oov: 0.01, bone: 0.0298 },
    { id: named("696e8772589599cd07908c31"), frames: 2986, flags: ["skeleton_break"], bone: 0.0944 },
    { id: named("6973021473eb6661306ee486"), frames: 2803, flags: ["skeleton_break"], bone: 0.0228 },
    { id: named("69b4ae0c1cdb3cb1bcb163db"), frames: 2398, flags: ["skeleton_break"], bone: 0.025 },
    { id: named("69b4ace7d99f32c1d53321aa"), frames: 2394, flags: ["skeleton_break"], bone: 0.0217 },
    { id: named("696bcc35c75cf6e4320e2a43"), frames: 2683, monitors: ["idle"], idle: 0.3101 },
    { id: named("69b332f9515f1ecf12131e16"), frames: 2099, monitors: ["idle"], idle: 0.2182 },
    { id: named("69b1cd9aa54d92d7ca5c8845"), frames: 1798, monitors: ["idle"], idle: 0.2202 },
  ];
  while (active.length < 132) active.push({ id: makeId(...TS.current), frames: freeformFrames() });
  for (const e of active) addEpisode({ generation: "current", active: true, sampleGroup: "random_freeform", prefix: "freeform", inBatch: true, ...e });

  const inactive = [
    ...Array.from({ length: 3 }, () => ({ flags: ["placeholder_head_pose"] })),
    ...Array.from({ length: 5 }, () => ({ flags: ["hand_out_of_view"], oov: uniform(0.011, 0.06) })),
    ...Array.from({ length: 4 }, () => ({ flags: ["skeleton_break"], bone: uniform(0.021, 0.06) })),
    ...Array.from({ length: 4 }, () => ({ monitors: ["idle"], idle: uniform(0.2, 0.33) })),
  ].map((e) => ({ id: makeId(...TS.current), frames: freeformFrames(), ...e }));
  inactive.push({ id: named("696b9c4d4c43650cbf6f5a80"), frames: 3120, flags: ["wrist_teleport"], wristStep: 0.412 });
  while (inactive.length < 65) inactive.push({ id: makeId(...TS.current), frames: freeformFrames() });
  for (const e of inactive) addEpisode({ generation: "current", active: false, sampleGroup: "random_freeform", prefix: "freeform", ...e });

  for (let i = 0; i < 3; i++) {
    addEpisode({ id: makeId(...TS.legacy), frames: randInt(1000, 3000), generation: "legacy", active: false, sampleGroup: "random_freeform", prefix: "freeform", flags: ["zero_rows"] });
  }
}

// --- random_flagship: 50 current (21 active) + 50 legacy --------------------------------------
{
  const active = [
    { id: named("692ee089952b26f4cc71a4c4"), frames: 159, flags: ["hand_out_of_view"], oov: 0.1258 },
    { id: named("692ea69aaec602a46af10589"), frames: 90, flags: ["skeleton_break"], bone: 0.0222 },
  ];
  while (active.length < 21) active.push({ id: makeId(...TS.current), frames: flagshipFrames() });
  for (const e of active) addEpisode({ generation: "current", active: true, sampleGroup: "random_flagship", prefix: "flagship", inBatch: true, ...e });

  const inactive = [
    { id: named("692ea9c9b0d3d3c9d2606a36"), frames: 151, flags: ["hand_out_of_view"], oov: 1, lensCover: true },
    { id: makeId(...TS.current), frames: flagshipFrames(), flags: ["hand_out_of_view"], oov: uniform(0.02, 0.2) },
    { id: makeId(...TS.current), frames: flagshipFrames(), flags: ["hand_out_of_view"], oov: uniform(0.02, 0.2) },
    { id: makeId(...TS.current), frames: flagshipFrames(), flags: ["skeleton_break"], bone: uniform(0.021, 0.08) },
    { id: makeId(...TS.current), frames: flagshipFrames(), flags: ["skeleton_break"], bone: uniform(0.021, 0.08) },
  ];
  while (inactive.length < 29) inactive.push({ id: makeId(...TS.current), frames: flagshipFrames() });
  for (const e of inactive) addEpisode({ generation: "current", active: false, sampleGroup: "random_flagship", prefix: "flagship", ...e });

  for (let i = 0; i < 50; i++) {
    const flags = ["zero_rows"];
    if (i === 3) flags.push("hand_out_of_view");
    if (i % 13 === 5) flags.push("skeleton_break");
    addEpisode({ id: makeId(...TS.legacy), frames: randInt(1000, 3000), generation: "legacy", active: false, sampleGroup: "random_flagship", prefix: "flagship", flags, oov: flags.includes("hand_out_of_view") ? 0.031 : undefined, bone: flags.includes("skeleton_break") ? uniform(0.021, 0.05) : undefined });
  }
}

// --- mono: 34 with the largest stored qa values, 110 at random -------------------------------
{
  const top = [
    { id: named("6a4a5004beb2ca21a5f56ced"), flags: ["wrist_teleport"], wristStep: 0.61, accel: 164 },
    { id: named("6a3ab104ae6f15c582500e2e"), flags: ["wrist_teleport"], wristStep: 0.48, accel: 120 },
    { id: named("6a60e79479b2f42cb4cd4f61"), flags: ["slam_jump", "wrist_teleport"], headRot: 175.8, headStep: 0.21, wristStep: 0.52 },
    { id: named("6a180e9a890cb02a3e1a6db6"), flags: ["slam_jump", "wrist_teleport"], headRot: 173.6, headStep: 0.61, wristStep: 0.63 },
    { id: makeId(...TS.mono), flags: ["slam_jump", "wrist_teleport"], headRot: 41.2, headStep: 0.34, wristStep: 0.36 },
    ...Array.from({ length: 4 }, () => ({ id: makeId(...TS.mono), flags: ["wrist_teleport"], wristStep: uniform(0.31, 0.9) })),
    ...Array.from({ length: 3 }, () => ({ id: makeId(...TS.mono), flags: ["hand_out_of_view"], oov: uniform(0.011, 0.066) })),
  ];
  while (top.length < 34) top.push({ id: makeId(...TS.mono) });
  for (const e of top) addEpisode({ generation: "mono", active: false, sampleGroup: "mono_top_qa", prefix: "mono", frames: randInt(900, 3600), topQa: true, ...e });

  const rnd = [
    ...Array.from({ length: 2 }, () => ({ flags: ["wrist_teleport"], wristStep: uniform(0.31, 0.5) })),
    ...Array.from({ length: 5 }, () => ({ flags: ["hand_out_of_view"], oov: uniform(0.011, 0.04) })),
    ...Array.from({ length: 2 }, () => ({ flags: ["skeleton_break"], bone: uniform(0.021, 0.04) })),
  ].map((e) => ({ id: makeId(...TS.mono), ...e }));
  while (rnd.length < 110) rnd.push({ id: makeId(...TS.mono) });
  for (const e of rnd) addEpisode({ generation: "mono", active: false, sampleGroup: "mono_random", prefix: "mono", frames: randInt(600, 3600), ...e });
}

/* --- metrics ------------------------------------------------------------------------------ */

const pickN = (arr, n) => shuffle(arr).slice(0, n);

// small out-of-view shares on unflagged episodes, so that 47 of 440 current and mono episodes have any
{
  const cur = episodes.filter((e) => e.generation === "current" && !e.flags.includes("hand_out_of_view"));
  for (const e of pickN(cur.filter((e) => e.active && e._.oov === undefined), 5)) e._.oov = uniform(0.0004, 0.0095);
  for (const e of pickN(cur.filter((e) => !e.active), 3)) e._.oov = uniform(0.0004, 0.0095);
  const mono = episodes.filter((e) => e.generation === "mono" && !e.flags.includes("hand_out_of_view"));
  for (const e of pickN(mono, 15)) e._.oov = uniform(0.0003, 0.009);
}

// 53 of 144 mono episodes have nonzero glitch_frames: all 34 top ones plus 19 random
for (const e of episodes) if (e._.topQa) e._.glitch = true;
for (const e of pickN(episodes.filter((e) => e.sampleGroup === "mono_random" && e.flags.length === 0), 19)) e._.glitch = true;

for (const e of episodes) {
  const x = e._;
  const g = e.generation;
  const placeholder = e.flags.includes("placeholder_head_pose");
  let headStep = uniform(0.0005, 0.025);
  let headRot = uniform(0.3, 2.6);
  if (g === "mono") {
    // glitch_frames counts head steps over 0.05 m or 10 degrees, so the maxima must agree with it
    headStep = x.glitch ? uniform(0.051, 0.25) : uniform(0.012, 0.049);
    headRot = x.glitch ? uniform(10.5, 38) : uniform(2, 9.8);
  }
  if (placeholder) {
    headStep = 0;
    headRot = 0;
  }
  if (x.slam) {
    headStep = 1.0999;
    headRot = 10.478;
  }
  if (x.headStep !== undefined) headStep = x.headStep;
  if (x.headRot !== undefined) headRot = x.headRot;
  let wristStep = g === "mono" ? uniform(0.05, 0.29) : Math.exp(Math.log(0.045) + 0.35 * gauss());
  if (x.slam) wristStep = 1.0258;
  if (x.wristStep !== undefined) wristStep = x.wristStep;
  wristStep = Math.min(wristStep, e.flags.includes("wrist_teleport") ? 5 : 0.295);
  const jitterBase = { current: 2.1, legacy: 5.9, mono: 4.6 }[g];
  const jitter = Math.max(0.8, jitterBase + (g === "current" ? 0.9 : 1.6) * gauss());
  const spans = g === "mono" ? 1 : e.prefix === "flagship" ? 0 : randInt(3, 23);
  e.metrics = {
    head_max_step_m: round(headStep, 4),
    head_max_rot_deg: round(headRot, 3),
    max_wrist_step_m: round(wristStep, 4),
    oov_frac_max: round(x.oov ?? 0, 4),
    oov_longest_s: x.oov ? round(x.oovRun ?? Math.min(e.seconds, Math.max(0.1, (x.oov * e.frames) / FPS / randInt(1, 3))), 2) : 0,
    bone_break_frac: round(x.bone ?? uniform(0, 0.012), 4),
    jitter_mm: round(jitter, 2),
    idle_strict_frac: g === "mono" ? round(uniform(0, 0.004), 4) : round(x.idle ?? uniform(0, 0.15), 4),
    annotation_spans: spans,
  };
  if (g === "legacy") {
    e.metrics.annotation_spans = randInt(0, 9);
    e.metrics.zero_row_frac = round(uniform(0.4, 0.95), 3);
  }
  if (g === "mono") {
    const glitch = x.topQa ? randInt(40, 420) : x.glitch ? randInt(1, 30) : 0;
    e.meckaQa = {
      max_cam_step_m: e.metrics.head_max_step_m,
      max_cam_rot_deg: e.metrics.head_max_rot_deg,
      max_wrist_step_m: e.metrics.max_wrist_step_m,
      zero_hand_frames: 0,
      frozen_cam_frames: 0,
      glitch_frames: glitch,
    };
  }
}
// monitors: metadata on all, annotations, jitter on the top 5% per generation
for (const e of episodes) {
  if (!e.monitors.includes("metadata")) e.monitors.push("metadata");
  if (e.generation === "mono" || (e.generation === "current" && e.prefix === "flagship")) e.monitors.push("annotations");
}
for (const e of pickN(episodes.filter((e) => e.generation === "legacy"), 10)) e.monitors.push("annotations");
for (const [g, k] of [
  ["current", 15],
  ["legacy", 3],
  ["mono", 8],
]) {
  const sorted = episodes.filter((e) => e.generation === g).sort((a, b) => b.metrics.jitter_mm - a.metrics.jitter_mm);
  for (const e of sorted.slice(0, k)) e.monitors.push("jitter");
}

/* ------------------------------------------------------------------------------------------ */
/* Episode details: series, events, keyframes                                                 */
/* ------------------------------------------------------------------------------------------ */

const frames = []; // { file, svg }
const svgEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// 2D template of an open hand (21 joints, MANO order), right hand, palm toward the camera
const HAND = [
  [0, 0],
  [-18, -12], [-30, -26], [-38, -40], [-44, -52],
  [-12, -48], [-14, -66], [-15, -78], [-16, -88],
  [0, -50], [0, -70], [0, -83], [0, -94],
  [11, -47], [12, -65], [13, -76], [14, -86],
  [21, -40], [24, -54], [26, -63], [28, -71],
];
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16], [0, 17], [17, 18], [18, 19], [19, 20],
];

function handPoints({ x, y, scale = 1.4, rot = 0, side = "right", stretch = 1 }) {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return HAND.map(([hx, hy], i) => {
    let px = side === "left" ? -hx : hx;
    let py = hy;
    if (stretch !== 1 && i >= 18) {
      // stretch the little finger's last bones
      const base = HAND[17];
      px = (side === "left" ? -base[0] : base[0]) + (px - (side === "left" ? -base[0] : base[0])) * stretch;
      py = base[1] + (py - base[1]) * stretch;
    }
    return [x + scale * (px * c - py * s), y + scale * (px * s + py * c)];
  });
}

function frameSvg({ seed, title, sub, hands = [], shift = 0, cover = false }) {
  const r = mulberry32(seed);
  const hue = 25 + Math.floor(r() * 40);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">`);
  parts.push(`<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue},14%,80%)"/><stop offset="1" stop-color="hsl(${hue},12%,62%)"/></linearGradient></defs>`);
  parts.push(`<rect width="640" height="360" fill="url(#g)"/>`);
  parts.push(`<polygon points="0,${Math.round(250 + r() * 20)} 640,${Math.round(230 + r() * 30)} 640,360 0,360" fill="hsl(${hue + 10},18%,${Math.round(44 + r() * 8)}%)"/>`);
  for (let i = 0; i < 4; i++) {
    const w = Math.round(50 + r() * 90);
    const h = Math.round(30 + r() * 60);
    const x = Math.round(40 + r() * 520 + shift);
    const y = Math.round(200 + r() * 60 - h);
    const col = `hsl(${Math.floor(r() * 360)},22%,${Math.round(48 + r() * 18)}%)`;
    parts.push(i % 2 ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${col}"/>` : `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${Math.round(w / 2.4)}" ry="${Math.round(h / 2.2)}" fill="${col}"/>`);
  }
  if (cover) parts.push(`<ellipse cx="360" cy="200" rx="360" ry="250" fill="hsl(22,30%,48%)" opacity="0.94"/>`);
  for (const h of hands) {
    const pts = handPoints(h).map(([px, py]) => [Math.round(px), Math.round(py)]);
    const color = h.side === "left" ? "#338ced" : "#f47230";
    const seg = BONES.map(([a, b]) => `M${pts[a][0]} ${pts[a][1]}L${pts[b][0]} ${pts[b][1]}`).join("");
    const dots = pts.map(([px, py]) => `M${px} ${py}h0`).join("");
    parts.push(`<path d="${seg}${dots}" stroke="#fff" stroke-width="5" stroke-linecap="round" fill="none" opacity=".85"/>`);
    parts.push(`<path d="${seg}" stroke="${color}" stroke-width="2.5" stroke-linecap="round" fill="none"/>`);
    parts.push(`<path d="${dots}" stroke="${color}" stroke-width="6" stroke-linecap="round"/>`);
    const inside = pts.some(([px, py]) => px >= 0 && px <= 640 && py >= 0 && py <= 360);
    if (!inside) {
      const cx = Math.min(626, Math.max(14, pts[0][0]));
      const cy = Math.min(346, Math.max(14, pts[0][1]));
      parts.push(`<circle cx="${cx}" cy="${cy}" r="11" fill="${color}" stroke="#fff" stroke-width="2"/>`);
      parts.push(`<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" font-weight="700" fill="#fff">${h.side === "left" ? "L" : "R"}</text>`);
    }
  }
  parts.push(`<rect x="10" y="10" width="${Math.max(150, 7.2 * Math.max(title.length, sub.length) + 20)}" height="40" rx="4" fill="rgba(11,11,11,0.62)"/>`);
  parts.push(`<text x="20" y="27" font-family="system-ui,sans-serif" font-size="12" font-weight="700" fill="#fff" letter-spacing="0.6">${svgEsc(title)}</text>`);
  parts.push(`<text x="20" y="43" font-family="ui-monospace,monospace" font-size="11" fill="#e7e7e7">${svgEsc(sub)}</text>`);
  parts.push(`</svg>`);
  return parts.join("");
}

function addFrame(file, opts) {
  frames.push({ file, svg: frameSvg(opts) });
  return `frames/${file}`;
}

function smoothNoise(n, scale, r) {
  const comps = Array.from({ length: 4 }, () => ({ f: 0.5 + r() * 6, p: r() * Math.PI * 2, a: 0.3 + r() }));
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (const c of comps) v += c.a * Math.sin((i / n) * c.f * Math.PI * 2 + c.p);
    out[i] = v * scale;
  }
  return out;
}

function makeDetail(row, extra) {
  const r = mulberry32(parseInt(row.id.slice(-8), 16));
  const T = row.frames;
  const nb = Math.min(600, T);
  const per = T / nb;
  const t = Array.from({ length: nb }, (_, i) => round(((i + 0.5) * per) / FPS, 3));
  const binOf = (frame) => Math.min(nb - 1, Math.floor(frame / per));
  const placeholder = row.flags.includes("placeholder_head_pose");
  const mono = row.generation === "mono";

  const n1 = smoothNoise(nb, 1, r);
  const n2 = smoothNoise(nb, 1, r);
  const n3 = smoothNoise(nb, 1, r);
  const n4 = smoothNoise(nb, 1, r);
  const pos = (x) => Math.max(0, x);
  const headSpeed = t.map((_, i) => (placeholder ? 0 : round(pos((mono ? 0.22 : 0.05) + (mono ? 0.12 : 0.025) * n1[i] + 0.02 * r()), 4)));
  const headRotSpeed = t.map((_, i) => (placeholder ? 0 : round(pos((mono ? 38 : 6) + (mono ? 22 : 3.5) * n2[i] + 2 * r()), 3)));
  const wl = t.map((_, i) => round(pos(0.32 + 0.22 * n3[i] + 0.12 * r()), 4));
  const wr = t.map((_, i) => round(pos(0.42 + 0.25 * n4[i] + 0.14 * r()), 4));
  // camera frame speeds differ by the head's motion
  const cl = wl.map((v, i) => round(pos(v * 0.92 + (placeholder ? 0 : 0.06 * n1[i]) + 0.03 * r()), 4));
  const cr = wr.map((v, i) => round(pos(v * 0.92 + (placeholder ? 0 : 0.06 * n2[i]) + 0.03 * r()), 4));
  const ool = t.map(() => 0);
  const oor = t.map(() => 0);
  const bl = t.map(() => round(0.05 + 0.03 * r() + (r() < 0.02 ? 0.15 * r() : 0), 4));
  const br = t.map(() => round(0.06 + 0.035 * r() + (r() < 0.02 ? 0.18 * r() : 0), 4));

  const events = [];
  const keyframes = [];
  const shortId = row.id.slice(0, 8);
  const kf = (frame, caption, checkId, hands, opts = {}) => {
    const file = `${shortId}_f${String(frame).padStart(5, "0")}.svg`;
    const image = addFrame(file, { seed: frame + parseInt(row.id.slice(-6), 16), title: "MOCK FRAME", sub: `${shortId}  frame ${frame}`, hands, ...opts });
    keyframes.push({ frame, t: round(frame / FPS, 2), image, overlay: hands.length > 0, caption, ...(checkId ? { checkId } : {}) });
  };
  const span = (arr, a, b, v) => {
    for (let i = binOf(a); i <= binOf(Math.max(a, b - 1)); i++) arr[i] = v;
  };

  if (placeholder) {
    events.push({ checkId: "placeholder_head_pose", startFrame: 0, endFrame: T, label: "Head pose is one constant value on every frame, x and y exactly 0", severity: "critical" });
    kf(Math.floor(T * 0.3), "The camera looks down at the work surface. The stored head pose never changes.", "placeholder_head_pose", [{ x: 250, y: 250, side: "left" }, { x: 400, y: 240, side: "right" }]);
    kf(Math.floor(T * 0.3) + 30, "One second later the background has shifted a little, so the camera moved while the pose stayed fixed.", "placeholder_head_pose", [{ x: 262, y: 246, side: "left" }, { x: 410, y: 236, side: "right" }], { shift: 6 });
  }
  if (extra.slamFrame !== undefined) {
    const f = extra.slamFrame;
    const b = binOf(f);
    headSpeed[b] = round(extra.headStep * FPS, 3);
    headRotSpeed[b] = round(extra.headRot * FPS, 2);
    wl[b] = round(extra.wristWorld * FPS, 3);
    wr[b] = round((extra.wristWorld - 0.004) * FPS, 3);
    cl[b] = round(0.011 * FPS, 3);
    cr[b] = round(0.007 * FPS, 3);
    events.push({ checkId: "slam_jump", startFrame: f, endFrame: f + 1, label: `Head steps ${extra.headStep.toFixed(2)} m in one frame while both wrists move under 12 mm relative to the camera`, severity: "critical" });
    events.push({ checkId: "wrist_teleport", startFrame: f, endFrame: f + 1, label: `Both wrists step about ${extra.wristWorld.toFixed(2)} m in world coordinates`, severity: "critical" });
    kf(f - 1, "Frame before the jump.", "slam_jump", [{ x: 280, y: 260, side: "left" }, { x: 420, y: 250, side: "right" }]);
    kf(f, "Frame of the jump. The view barely changes, so the stored trajectory jumped and the camera did not.", "slam_jump", [{ x: 282, y: 259, side: "left" }, { x: 421, y: 251, side: "right" }], { shift: 2 });
  }
  if (row.flags.includes("hand_out_of_view")) {
    const share = row.metrics.oov_frac_max;
    const side = extra.oovSide ?? "right";
    const arr = side === "left" ? ool : oor;
    if (share >= 0.99) {
      span(arr, 0, T, 1);
      events.push({ checkId: "hand_out_of_view", startFrame: 0, endFrame: T, label: `${side === "left" ? "Left" : "Right"} hand projects outside the image on every frame`, severity: "critical" });
    } else {
      const len = Math.max(2, Math.round(share * T));
      const start = extra.oovAtEnd ? T - len : Math.floor(T * (0.25 + 0.4 * r()));
      span(arr, start, start + len, 1);
      events.push({ checkId: "hand_out_of_view", startFrame: start, endFrame: start + len, label: `${side === "left" ? "Left" : "Right"} hand outside the image for ${(len / FPS).toFixed(1)} s with full keypoints`, severity: "critical" });
    }
    const mid = Math.min(T - 1, events.at(-1).startFrame + Math.floor((events.at(-1).endFrame - events.at(-1).startFrame) / 2));
    const handsDrawn = side === "left" ? [{ x: -150, y: 200, side: "left" }, { x: 420, y: 240, side: "right" }] : [{ x: 240, y: 250, side: "left" }, { x: 820, y: 230, side: "right" }];
    kf(mid, extra.lensCover ? "A hand covers the lens at the end of the clip, and both hand estimates are meaningless." : `Only one hand is in view while the ${side} hand still has full 3D keypoints, drawn off the image edge.`, "hand_out_of_view", handsDrawn, { cover: !!extra.lensCover });
  }
  if (row.flags.includes("skeleton_break")) {
    const nspans = 3;
    for (let k = 0; k < nspans; k++) {
      const start = Math.floor(T * (0.15 + 0.25 * k + 0.1 * r()));
      const len = Math.max(2, Math.floor((row.metrics.bone_break_frac * T) / nspans));
      for (let i = binOf(start); i <= binOf(start + len); i++) br[i] = round(0.3 + 0.35 * r(), 4);
      events.push({ checkId: "skeleton_break", startFrame: start, endFrame: start + len, label: "Right little finger bone more than 25% and 1 cm off its median", severity: "major" });
    }
    const f = events.filter((e) => e.checkId === "skeleton_break")[0].startFrame;
    kf(f, "The right hand is truncated at the image edge and the drawn skeleton stretches its little finger.", "skeleton_break", [{ x: 250, y: 250, side: "left" }, { x: 590, y: 240, side: "right", stretch: 1.7 }]);
  }
  if (row.flags.includes("wrist_teleport") && extra.slamFrame === undefined) {
    const f = Math.floor(T * (0.3 + 0.4 * r()));
    const b = binOf(f);
    wl[b] = round(row.metrics.max_wrist_step_m * FPS, 3);
    cl[b] = round(row.metrics.max_wrist_step_m * FPS * 0.97, 3);
    events.push({ checkId: "wrist_teleport", startFrame: f, endFrame: f + 1, label: `Left wrist steps ${row.metrics.max_wrist_step_m.toFixed(2)} m in one frame`, severity: "critical" });
    if (row.flags.includes("slam_jump")) {
      headSpeed[b] = round(row.metrics.head_max_step_m * FPS, 3);
      headRotSpeed[b] = round(row.metrics.head_max_rot_deg * FPS, 2);
      cl[b] = round(0.009 * FPS, 3);
      cr[b] = round(0.012 * FPS, 3);
      events.push({ checkId: "slam_jump", startFrame: f, endFrame: f + 1, label: `Head turns ${row.metrics.head_max_rot_deg.toFixed(1)} degrees in one frame while the wrists stay still relative to the camera`, severity: "critical" });
    }
    kf(f, "Frame of the wrist step.", "wrist_teleport", [{ x: 260, y: 250, side: "left" }, { x: 400, y: 245, side: "right" }]);
  }
  if (row.monitors.includes("idle")) {
    const len = Math.floor(row.metrics.idle_strict_frac * T * 0.6);
    const start = Math.floor(T * 0.4);
    for (let i = binOf(start); i <= binOf(start + len); i++) {
      wl[i] = round(0.01 + 0.01 * r(), 4);
      wr[i] = round(0.012 + 0.01 * r(), 4);
      cl[i] = wl[i];
      cr[i] = wr[i];
    }
    events.push({ checkId: "idle", startFrame: start, endFrame: start + len, label: `Strict idle for ${(len / FPS).toFixed(1)} s, both wrists under 3 cm/s`, severity: "minor" });
    kf(start + Math.floor(len / 2), "Mid point of the longest idle span. The fingers work while the wrists stay still, so this may be fine manipulation.", "idle", [{ x: 280, y: 255, side: "left" }, { x: 380, y: 250, side: "right" }]);
  }
  if (row.monitors.includes("annotations") && row.metrics.annotation_spans === 0) {
    events.push({ checkId: "annotations", startFrame: 0, endFrame: T, label: "No annotation spans", severity: "minor" });
  }
  if (row.flags.includes("zero_rows")) {
    const start = Math.floor(T * 0.2);
    const len = Math.floor(T * 0.6);
    span(ool, start, start + len, 0);
    events.push({ checkId: "zero_rows", startFrame: start, endFrame: start + len, label: "Left hand rows are all zero (hand lost)", severity: "critical" });
  }
  if (keyframes.length === 0) {
    kf(Math.floor(T / 2), "Middle frame with both projected skeletons on the hands.", undefined, [{ x: 250, y: 250, side: "left" }, { x: 400, y: 245, side: "right" }]);
  }

  // head path: a damped random walk, a single point for a placeholder, a jump for SLAM
  const headPathXY = [];
  const np = Math.min(400, nb);
  let px = 0;
  let py = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < np; i++) {
    const frame = Math.floor((i / np) * T);
    if (!placeholder) {
      vx = 0.9 * vx + (mono ? 0.03 : 0.006) * gauss();
      vy = 0.9 * vy + (mono ? 0.03 : 0.006) * gauss();
      px += vx - 0.02 * px;
      py += vy - 0.02 * py;
      if (extra.slamFrame !== undefined && frame >= extra.slamFrame && headPathXY.length && frame - Math.floor(T / np) < extra.slamFrame) {
        px += extra.headStep * 0.82;
        py += extra.headStep * 0.57;
      }
    }
    headPathXY.push([round(px, 4), round(py, 4)]);
  }

  return {
    id: row.id,
    fps: FPS,
    frames: T,
    series: {
      t,
      headSpeed,
      headRotSpeed,
      wristSpeedWorld: { left: wl, right: wr },
      wristSpeedCamera: { left: cl, right: cr },
      outOfView: { left: ool, right: oor },
      boneDev: { left: bl, right: br },
    },
    headPathXY,
    events: events.sort((a, b) => a.startFrame - b.startFrame),
    keyframes: keyframes.sort((a, b) => a.frame - b.frame),
  };
}

const byId = new Map(episodes.map((e) => [e.id, e]));
const DETAIL = [
  ["69b5336c9e5d189b4aae8437", { slamFrame: 655, headStep: 1.0999, headRot: 10.478, wristWorld: 1.0258 }],
  ["696bc9032c7243cd72c85139", {}],
  ["692ee089952b26f4cc71a4c4", { oovSide: "right" }],
  ["69716a85a3492b577d5cab5a", { oovSide: "right" }],
  ["692ea9c9b0d3d3c9d2606a36", { oovSide: "left", lensCover: true }],
  ["692ea8122fa9ba56c08f818c", { oovSide: "left", oovAtEnd: true, lensCover: true }],
  ["69b1c3cf47ea4996a92d68d9", {}],
  ["696e88c5f30588a493c07e62", {}],
  ["6a60e79479b2f42cb4cd4f61", {}],
  ["6a180e9a890cb02a3e1a6db6", {}],
  ["6a4a5004beb2ca21a5f56ced", {}],
];
// a clean current, a clean mono and a legacy episode
const cleanCurrent = episodes.find((e) => e.sampleGroup === "random_freeform" && e.active && e.flags.length === 0 && !e.monitors.includes("idle") && !e.monitors.includes("jitter"));
const cleanMono = episodes.find((e) => e.sampleGroup === "mono_random" && e.flags.length === 0 && e.meckaQa.glitch_frames === 0);
const legacyOne = episodes.find((e) => e.generation === "legacy" && e.flags.length === 1);
DETAIL.push([cleanCurrent.id, {}], [cleanMono.id, {}], [legacyOne.id, {}]);

const details = [];
for (const [id, extra] of DETAIL) {
  const row = byId.get(id);
  row.hasDetail = true;
  details.push(makeDetail(row, extra));
}

/* ------------------------------------------------------------------------------------------ */
/* Audit                                                                                      */
/* ------------------------------------------------------------------------------------------ */

const REVIEWERS = [
  { id: "claude-opus-5.5", label: "Claude Opus 5.5", kind: "model", model: "claude-opus-5-5", note: "Run headless through the Claude Code CLI with the Read tool so it can view the images. One call per item, cached on disk by the hash of prompt, images and model." },
  { id: "claude-sonnet-5.5", label: "Claude Sonnet 5.5", kind: "model", model: "claude-sonnet-5-5", note: "Same prompt and images as the other reviewer, run independently. Neither reviewer sees the other's label or whether the item was flagged." },
];

const RUBRIC = {
  hand_out_of_view: {
    question: (side) => `Is the ${side} hand visible in this frame?`,
    options: ["Fully visible", "Partly visible", "Not visible", "Hand covering the lens"],
    guidance: "The projected skeleton of the hand in question is drawn where it lands, with a marker at the image edge when it falls outside. Judge the image, not the skeleton. A hand pressed against the lens counts as covering the lens.",
    images: 1,
    flaggedTruth: { "Not visible": 20, "Hand covering the lens": 5, "Partly visible": 4, "Fully visible": 1 },
    controlTruth: { "Fully visible": 12, "Partly visible": 2, "Not visible": 1 },
    defect: () => ["Not visible", "Hand covering the lens"],
  },
  placeholder_head_pose: {
    question: () => "Did the camera move between these frames?",
    options: ["Yes, clearly", "Yes, slightly", "No"],
    guidance: "The two frames are one second apart. Compare the background, not the hands. A shift of a few pixels in the background counts as slight movement.",
    images: 2,
    flaggedTruth: { "Yes, slightly": 12, "Yes, clearly": 2, No: 6 },
    controlTruth: { "Yes, clearly": 9, "Yes, slightly": 5, No: 1 },
    // flagged items store a constant pose, so movement means the pose is a placeholder;
    // controls store a moving pose, so a still camera means the stored motion is not real
    defect: (kind) => (kind === "flagged" ? ["Yes, clearly", "Yes, slightly"] : ["No"]),
  },
  slam_jump: {
    question: () => "Is the view change consistent with the camera moving more than 30 cm, or turning more than 30 degrees, in 1/30 s?",
    options: ["Yes", "No", "Cannot tell"],
    guidance: "The frames are consecutive, just before and just after a large step in the stored head pose. A real move of that size in 1/30 s would change most of the view.",
    images: 2,
    flaggedTruth: { No: 4, "Cannot tell": 1 },
    controlTruth: { No: 7, Yes: 1, "Cannot tell": 2 },
    defect: () => ["No"],
  },
  skeleton_break: {
    question: () => "Does the drawn skeleton follow the hand?",
    options: ["Yes", "Partly", "No"],
    guidance: "Look at each finger. Partly means one finger or the palm is clearly off while the rest follows the hand.",
    images: 1,
    flaggedTruth: { No: 12, Partly: 10, Yes: 8 },
    controlTruth: { Yes: 13, Partly: 2 },
    defect: () => ["Partly", "No"],
  },
};

const REASONS = {
  hand_out_of_view: {
    "Fully visible": ["The hand is fully inside the frame and the skeleton sits on it.", "All five fingers and the wrist are visible near the drawn joints."],
    "Partly visible": ["Only the fingertips show at the edge of the frame.", "The wrist and palm are visible, the fingers leave the frame at the top."],
    "Not visible": ["No hand appears anywhere near the edge marker.", "The projected joints fall beyond the image edge and no hand is visible in the frame."],
    "Hand covering the lens": ["A blurred skin-toned shape fills most of the frame, consistent with a hand over the lens.", "The view is blocked by a hand very close to the camera."],
  },
  placeholder_head_pose: {
    "Yes, clearly": ["Objects on the table shift by more than a tenth of the frame.", "The table edge moves and rotates between the frames."],
    "Yes, slightly": ["The background shifts by a few pixels to the left.", "Small but consistent shift of the objects, so the camera moved a little."],
    No: ["The background is identical in both frames.", "No visible shift in the table edge or the objects."],
  },
  slam_jump: {
    Yes: ["The view changes almost completely between the frames.", "The scene rotates strongly, consistent with a fast head turn."],
    No: ["The view is nearly identical, so the camera did not move 30 cm.", "Same shelf and hand positions in both frames, a small change at most."],
    "Cannot tell": ["Both frames are heavily blurred.", "The frames are too dark to compare."],
  },
  skeleton_break: {
    Yes: ["Every finger of the skeleton lies on the visible hand.", "The skeleton follows the hand closely."],
    Partly: ["The little finger of the skeleton stretches past the real finger.", "Palm joints are on the hand but two fingertips are off."],
    No: ["The skeleton is stretched across the frame and does not match the hand shape.", "The hand is cut off at the edge and the drawn joints are far from it."],
  },
};

const ar = mulberry32(5);
const auditItems = [];
let itemNo = 0;
for (const [checkId, rb] of Object.entries(RUBRIC)) {
  const flaggedPool = episodes.filter((e) => e.flags.includes(checkId) && e.generation !== "legacy");
  // controls come from the same generations as the flagged items
  const flaggedGens = new Set(flaggedPool.map((e) => e.generation));
  const controlPool = episodes.filter((e) => !e.flags.includes(checkId) && flaggedGens.has(e.generation));
  for (const kind of ["flagged", "control"]) {
    const truthCounts = kind === "flagged" ? rb.flaggedTruth : rb.controlTruth;
    const truths = Object.entries(truthCounts).flatMap(([label, n]) => Array(n).fill(label));
    truths.forEach((truth, i) => {
      const ep = (kind === "flagged" ? flaggedPool : controlPool)[(i * 7 + randInt(0, 3)) % (kind === "flagged" ? flaggedPool : controlPool).length];
      const frame = randInt(30, Math.max(31, ep.frames - 31));
      const side = ar() < 0.5 ? "left" : "right";
      itemNo += 1;
      const id = `a${String(itemNo).padStart(3, "0")}`;
      const short = ep.id.slice(0, 8);
      const handsFor = () => {
        if (checkId === "hand_out_of_view") {
          const pos = { "Fully visible": [320, 230], "Partly visible": [side === "left" ? 30 : 610, 230], "Not visible": [side === "left" ? -140 : 780, 220], "Hand covering the lens": [330, 230] }[truth];
          return [{ x: pos[0], y: pos[1], side }];
        }
        if (checkId === "skeleton_break") {
          return [{ x: 330, y: 240, side: "right", stretch: truth === "Yes" ? 1 : truth === "Partly" ? 1.5 : 2.2, rot: truth === "No" ? 0.7 : 0 }];
        }
        return [{ x: 260, y: 250, side: "left" }, { x: 400, y: 245, side: "right" }];
      };
      const images = [];
      const seedBase = itemNo * 97;
      if (rb.images === 1) {
        images.push(addFrame(`audit_${id}.svg`, { seed: seedBase, title: "MOCK FRAME", sub: `${short}  frame ${frame}`, hands: handsFor(), cover: truth === "Hand covering the lens" }));
      } else {
        const moved = truth === "Yes, clearly" ? 40 : truth === "Yes, slightly" ? 6 : truth === "Yes" ? 160 : 0;
        images.push(addFrame(`audit_${id}_a.svg`, { seed: seedBase, title: "MOCK FRAME", sub: `${short}  frame ${frame}`, hands: handsFor() }));
        images.push(addFrame(`audit_${id}_b.svg`, { seed: seedBase, title: "MOCK FRAME", sub: `${short}  frame ${frame + (checkId === "slam_jump" ? 1 : 30)}`, hands: handsFor(), shift: moved }));
      }
      const labelFor = (accuracy) => {
        if (ar() < accuracy) return truth;
        const others = rb.options.filter((o) => o !== truth);
        return others[Math.floor(ar() * others.length)];
      };
      const reasonFor = (label) => {
        const list = REASONS[checkId][label];
        return list[Math.floor(ar() * list.length)];
      };
      const opusLabel = labelFor(0.9);
      const sonnetLabel = ar() < 0.4 ? opusLabel : labelFor(0.8);
      auditItems.push({
        id,
        checkId,
        episodeId: ep.id,
        frame,
        kind,
        images,
        question: rb.question(side),
        options: rb.options,
        defectOptions: rb.defect(kind),
        labels: [
          { reviewer: REVIEWERS[0].id, label: opusLabel, reason: reasonFor(opusLabel) },
          { reviewer: REVIEWERS[1].id, label: sonnetLabel, reason: reasonFor(sonnetLabel) },
        ],
      });
    });
  }
}
const auditShuffled = shuffle(auditItems, mulberry32(99));

const audit = {
  reviewers: REVIEWERS,
  rubric: Object.entries(RUBRIC).map(([checkId, rb]) => ({ checkId, question: rb.question("left or right"), guidance: rb.guidance })),
  design:
    "For each gate check, up to 30 flagged items and up to 15 controls were drawn. A control is an unflagged frame or episode from the same generation. Items were shuffled, and the reviewers saw only the images and the rubric question, never whether an item was flagged. An item counts as a confirmed defect when both reviewers choose a defect answer.",
  items: auditShuffled,
};

function auditSummary(checkId) {
  const items = auditItems.filter((i) => i.checkId === checkId);
  const isDefect = (item, reviewer) => item.defectOptions.includes(item.labels.find((l) => l.reviewer === reviewer).label);
  const both = (item) => REVIEWERS.every((r) => isDefect(item, r.id));
  const flagged = items.filter((i) => i.kind === "flagged");
  const controls = items.filter((i) => i.kind === "control");
  const confirmed = flagged.filter(both).length;
  const ctlDefect = controls.filter(both).length;
  const precision = clopperPearson(confirmed, flagged.length);
  const a = items.map((i) => isDefect(i, REVIEWERS[0].id));
  const b = items.map((i) => isDefect(i, REVIEWERS[1].id));
  const k = kappaWithBootstrap(a, b, { reps: 2000, seed: 7 });
  const pct = (x) => `${(100 * x).toFixed(0)}%`;
  return {
    flaggedReviewed: flagged.length,
    flaggedConfirmed: confirmed,
    precision: { rate: round(precision.rate, 4), ciLow: round(precision.ciLow, 4), ciHigh: round(precision.ciHigh, 4), method: "clopper-pearson" },
    controlsReviewed: controls.length,
    controlsWithDefect: ctlDefect,
    agreement: { kappa: round(k.kappa, 3), ciLow: round(k.ciLow, 3), ciHigh: round(k.ciHigh, 3), raters: REVIEWERS.map((r) => r.id), items: items.length },
    summary: `Both models confirm ${confirmed} of ${flagged.length} flagged items (${pct(precision.rate)}, ${pct(precision.ciLow)} to ${pct(precision.ciHigh)}) and find the defect in ${ctlDefect} of ${controls.length} controls.`,
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Benchmark                                                                                  */
/* ------------------------------------------------------------------------------------------ */

const DEFECTS = [
  { id: "zero_gap", label: "Gap written as zeros", sizes: [3, 10, 30, 90], unit: "frames", description: "A run of frames on one hand replaced with all-zero rows, the way the converter encodes a lost hand." },
  { id: "hold_gap", label: "Gap held at the last value", sizes: [3, 10, 30, 90], unit: "frames", description: "A run of frames on one hand that repeats the last good frame." },
  { id: "linear_gap", label: "Gap filled with a straight line", sizes: [3, 10, 30, 90], unit: "frames", description: "A run of frames on one hand interpolated linearly between its ends." },
  { id: "joint_noise", label: "Noise on every joint", sizes: [0.5, 1, 2, 4], unit: "mm", description: "Gaussian noise added to every joint of one hand for the whole episode, sigma as given." },
  { id: "hand_glitch", label: "Single frame hand glitch", sizes: [0.02, 0.05, 0.1, 0.3], unit: "m", description: "One frame where a whole hand is displaced by the given distance and returns." },
  { id: "head_jump", label: "Head (SLAM) jump", sizes: [0.01, 0.02, 0.05, 0.1], unit: "m", description: "A step in the head pose that persists, with the hands moved by the same offset in world coordinates." },
  { id: "lr_swap", label: "Left and right swapped", sizes: [2], unit: "s", description: "The left and right hand streams exchanged for the given duration." },
  { id: "finger_stretch", label: "Finger stretched", sizes: [1.3, 1.5], unit: "x", description: "One finger's bones scaled by the given factor for one second." },
];

const RECALL = [
  // defectId, checkId, checkVersion, { generation: [recall per size] }, { generation: false alarm rate }
  ["zero_gap", "zero_rows", "v1", { current: [1, 1, 1, 1], mono: [1, 1, 1, 1] }, { current: 0, mono: 0 }],
  ["joint_noise", "jitter", "v1", { current: [0.07, 0.28, 1, 1], mono: [0.05, 0.17, 0.83, 1] }, { current: 0.05, mono: 0.05 }],
  ["hand_glitch", "wrist_teleport", "v1", { current: [0, 0.13, 1, 1], mono: [0, 0, 1, 1] }, { current: 0.001, mono: 0.001 }],
  ["head_jump", "slam_jump", "v1", { current: [0, 0.02, 1, 1], mono: [0, 0, 0.02, 1] }, { current: 0.001, mono: 0.001 }],
  ["head_jump", "mecka_qa", "glitch_frames", { current: [0, 0, 0.52, 1], mono: [0.02, 0.02, 0.55, 1] }, { current: 0, mono: 0.35 }],
  ["lr_swap", "derived_streams", "v1", { current: [1], mono: [0] }, { current: 0, mono: 0 }],
  ["finger_stretch", "skeleton_break", "v1", { current: [0.03, 0.28], mono: [0.8, 1] }, { current: 0.001, mono: 0.001 }],
];

const BASE = [
  { generation: "current", candidates: 60, preExistingFlagged: 9, removed: 9, used: 51 },
  { generation: "mono", candidates: 60, preExistingFlagged: 14, removed: 14, used: 46 },
];
const usedBy = Object.fromEntries(BASE.map((b) => [b.generation, b.used]));

const benchResults = [];
for (const [defectId, checkId, checkVersion, recalls, fa] of RECALL) {
  const defect = DEFECTS.find((d) => d.id === defectId);
  for (const [generation, values] of Object.entries(recalls)) {
    defect.sizes.forEach((size, i) => {
      const n = usedBy[generation];
      benchResults.push({ defectId, checkId, checkVersion, generation, size, recall: round(Math.round(values[i] * n) / n, 4), n, falseAlarmRate: fa[generation] });
    });
  }
}

function comparison(generation, size) {
  const n = usedBy[generation];
  const rec = (checkId) => benchResults.find((r) => r.defectId === "head_jump" && r.checkId === checkId && r.generation === generation && r.size === size).recall;
  const a = Math.round(rec("mecka_qa") * n);
  const b = Math.round(rec("slam_jump") * n);
  const both = Math.min(a, b);
  const aOnly = a - both;
  const bOnly = b - both;
  const neither = n - both - aOnly - bOnly;
  return {
    label: `Mecka's glitch rule against slam_jump, ${size * 100} cm head jumps, ${generation}`,
    a: "mecka_glitch_rule",
    b: "slam_jump",
    defectId: "head_jump",
    generation,
    size,
    aOnly,
    bOnly,
    both,
    neither,
    mcnemarP: Number(mcnemarExact(aOnly, bOnly).toPrecision(4)),
  };
}

const manifest = {
  version: "planted-v1",
  seed: 20261218,
  base: BASE,
  defects: DEFECTS,
  thresholds: { budget_frames: 0.001, budget_episodes: 0.05 },
};
const benchmark = {
  version: "planted-v1",
  frozenAt: "2026-12-18T16:40:00Z",
  seed: 20261218,
  manifestSha256: createHash("sha256").update(JSON.stringify(manifest)).digest("hex"),
  base: BASE,
  defects: DEFECTS,
  results: benchResults,
  comparisons: [comparison("current", 0.05), comparison("mono", 0.05), comparison("current", 0.1), comparison("mono", 0.1)],
  notes: [
    "The base set is not clean. 9 of 60 current and 14 of 60 mono candidates were already flagged by a gate check before planting, and were removed.",
    "Recall is localized, so a detection counts only when a flagged frame lies within 2 frames of the planted defect.",
    "Frame level thresholds are calibrated per generation at a false-alarm budget of 0.1% of clean frames, and episode level ones at 5% of clean episodes.",
    "Mecka's glitch rule is a fixed threshold, so its false-alarm rate is measured, not set. It fires on 35% of the cleaned mono episodes.",
    "Planting cannot test hand_out_of_view, because the projection is the label. That check is measured by the audit only.",
    "No check in this version targets held or straight-line gaps. A learned gap filler would produce natural motion that none of these rules sees.",
  ],
};

/* ------------------------------------------------------------------------------------------ */
/* Checks                                                                                     */
/* ------------------------------------------------------------------------------------------ */

const CHECKS = [
  {
    id: "mecka_qa",
    name: "Mecka's own QA, reproduced",
    kind: "baseline",
    severity: "info",
    question: "Does the gate reproduce the six fields of the qa block Mecka stores on mono episodes?",
    rule: "Recompute max_cam_step_m, max_cam_rot_deg, max_wrist_step_m, zero_hand_frames, frozen_cam_frames and glitch_frames from the raw arrays. glitch_frames counts frames where the head moves more than 0.05 m or turns more than 10 degrees in one frame. The flagged count is episodes with nonzero glitch_frames.",
    params: { glitch_step_m: 0.05, glitch_rot_deg: 10, tolerance: 1e-9 },
    why: "A team that trusts the stored qa block should know exactly what it measures. Reproducing it is the regression test, and it shows what the block cannot see.",
    gaming: "The block can be passed by filling lost hands, since zero_hand_frames only counts empty hands, and a wrist teleport never raises glitch_frames, since the rule ignores the hands. The visibility and wrist checks close both gaps.",
    disposition: "none",
    dispositionDetail: "Reference only. The gate reports the stored values next to its own.",
    implementation: "pipeline/shipgate/checks/mecka_qa.py",
    flaggedBy: (e) => e.meckaQa !== null && e.meckaQa.glitch_frames > 0,
    generations: ["mono"],
    floor: { defectId: "head_jump", checkId: "mecka_qa", budget: "fixed rule, 5 cm or 10 degrees per frame", summary: "catches half of 5 cm head jumps on either generation, and fires on 35% of clean mono episodes" },
  },
  {
    id: "hand_out_of_view",
    name: "Hand outside the camera image",
    kind: "gate",
    severity: "critical",
    question: "Does a hand with full keypoints project entirely outside the camera image?",
    rule: "Project the 21 joints of each hand through the head pose and the stored intrinsics. A frame is flagged when a hand has data but no joint lands inside the 640 by 360 image, and the episode is flagged when that happens on more than 1% of frames.",
    params: { image_width_px: 640, image_height_px: 360, max_frame_share: 0.01, trim_margin_frames: 15, drop_above_share: 0.2 },
    why: "Hand coverage reads 100% because the pipeline fills lost hands. A policy trained on a filled hand learns a pose nobody saw, and a hand covering the lens at the end of a clip teaches a meaningless grasp.",
    gaming: "A pipeline passes any coverage metric by always writing a hand. Projecting the hand into the image ties the 3D estimate to what the camera saw, and the audit checks the projection against the frame.",
    disposition: "trim",
    dispositionDetail: "Trim the flagged frames plus 15 frames either side. Drop the episode when more than 20% of frames are flagged.",
    implementation: "pipeline/shipgate/checks/visibility.py",
    frameMetric: "oov_frac_max",
  },
  {
    id: "placeholder_head_pose",
    name: "Placeholder head pose",
    kind: "gate",
    severity: "critical",
    question: "Is the stored head pose one constant value on every frame?",
    rule: "Flag the episode when obs_head_pose is identical on every frame.",
    params: { tolerance_m: 0, tolerance_deg: 0 },
    why: "Training expresses every action relative to the head frame. A constant pose written in place of a trajectory turns camera motion into hand motion, and the EgoVerse validator passes it.",
    gaming: "A pipeline could add small noise to a constant pose to pass an exact repeat test. Comparing head rotation with image motion between frames one second apart closes that gap.",
    disposition: "mark",
    dispositionDetail: "Mark as not an egocentric trajectory and hold from egocentric action deliveries. The hand data stays usable in the camera frame.",
    implementation: "pipeline/shipgate/checks/head_pose.py",
  },
  {
    id: "slam_jump",
    name: "SLAM jump confirmed in the camera frame",
    kind: "gate",
    severity: "critical",
    question: "Does the head pose jump in one frame while the hands stay still relative to the camera?",
    rule: "Flag a frame where the head moves more than 0.30 m or turns more than 30 degrees in one frame, and both wrists move less than 3 cm relative to the camera in that frame.",
    params: { head_step_m: 0.3, head_rot_deg: 30, wrist_cam_step_m: 0.03 },
    why: "Every action chunk that spans the jump teaches a motion that never happened. In one active episode a single frame moves the head 1.10 m while the wrists move 7 to 11 mm relative to the camera.",
    gaming: "A smoothing pass can spread a jump over several frames and slip under a one frame threshold. Checking the jump against the camera frame wrists, and measuring the floor with planted jumps, keeps the rule honest.",
    disposition: "trim",
    dispositionDetail: "Split the episode at the jump, or trim the action chunks that span it.",
    implementation: "pipeline/shipgate/checks/slam.py",
    floor: { defectId: "head_jump", checkId: "slam_jump", budget: "0.1% of clean frames", summary: "caught from 5 cm on current data and from 10 cm on mono data" },
  },
  {
    id: "wrist_teleport",
    name: "Wrist teleport",
    kind: "gate",
    severity: "critical",
    question: "Does a wrist move more than 30 cm in one frame?",
    rule: "Flag a frame where either wrist moves more than 0.30 m in world coordinates in one frame.",
    params: { wrist_step_m: 0.3 },
    why: "A 30 cm wrist step in 1/30 s is a speed of 9 m/s, which no hand reaches while manipulating. Mecka's QA records the step in max_wrist_step_m but never counts it.",
    gaming: "Interpolating across the teleport hides it from a step test. The skeleton and visibility checks still see the filled frames.",
    disposition: "trim",
    dispositionDetail: "Trim the frames around the step plus 15 frames either side.",
    implementation: "pipeline/shipgate/checks/kinematics.py",
    floor: { defectId: "hand_glitch", checkId: "wrist_teleport", budget: "0.1% of clean frames", summary: "caught from 10 cm on both generations, while 5 cm glitches hide in the data's own acceleration tail" },
  },
  {
    id: "skeleton_break",
    name: "Skeleton break",
    kind: "gate",
    severity: "major",
    question: "Does a bone change length by more than 25% and more than 1 cm against its episode median?",
    rule: "A frame is flagged when any of the 20 bones of a hand is more than 25% and more than 1 cm off its episode median, and the episode is flagged when that happens on more than 2% of frames.",
    params: { rel_dev: 0.25, abs_dev_m: 0.01, max_frame_share: 0.02 },
    why: "A hand whose bones stretch and shrink is not a hand. The 1 cm floor keeps the little finger's short last bone from flagging keypoint noise.",
    gaming: "A pipeline that fits a hand model of fixed shape passes this check by construction, even when the hand is in the wrong place. The visibility check and the audit cover placement.",
    disposition: "review",
    dispositionDetail: "Queue the flagged spans for review. Nothing is dropped automatically.",
    implementation: "pipeline/shipgate/checks/skeleton.py",
    frameMetric: "bone_break_frac",
    floor: { defectId: "finger_stretch", checkId: "skeleton_break", budget: "0.1% of clean frames", summary: "a 1.5x finger stretch is caught on 28% of current episodes and on every mono episode" },
  },
  {
    id: "derived_streams",
    name: "Derived stream verifiers",
    kind: "verifier",
    severity: "critical",
    question: "Do the redundant streams agree with the keypoints they are derived from?",
    rule: "Wrist pose equals keypoint 0, the end effector equals the centroid of joints 0, 5, 9, 13 and 17, rotations are consistent with the keypoints, and a dataset uses one left wrist convention.",
    params: { pos_tol_mm: 0.001, rot_tol_deg: 0.01 },
    why: "These identities hold exactly in every episode today. When one breaks, a pipeline changed, and every episode after that change is suspect.",
    gaming: "They cannot be gamed by content, because they tie redundant streams together. They only catch pipeline regressions, such as the left wrist convention that differs between current and mono.",
    disposition: "drop",
    dispositionDetail: "Drop and report as a pipeline regression.",
    implementation: "pipeline/shipgate/checks/derived.py",
    floor: { defectId: "lr_swap", checkId: "derived_streams", budget: "exact identities, no false alarms on the clean base", summary: "a 2 s left right swap is caught on current data but not on mono data" },
  },
  {
    id: "zero_rows",
    name: "Zero rows within total_frames",
    kind: "verifier",
    severity: "critical",
    question: "Does any array hold an all-zero row inside the episode's real frames?",
    rule: "Flag all-zero rows within [:total_frames] only, so the zero padding that mono arrays carry after total_frames is not counted.",
    params: { slice_to_total_frames: true },
    why: "An all-zero row is a lost hand written as zeros, and its zero quaternion breaks any rotation loss. The repository's scanner reads the padding too and reports thousands of rows that are not real.",
    gaming: "A pipeline can write a filled hand instead of zeros and pass. That is why the visibility check exists.",
    disposition: "drop",
    dispositionDetail: "Drop the episode.",
    implementation: "pipeline/shipgate/checks/zero_rows.py",
    floor: { defectId: "zero_gap", checkId: "zero_rows", budget: "exact rule, no false alarms on the clean base", summary: "every planted zero gap is caught from 3 frames, with no false alarms" },
  },
  {
    id: "jitter",
    name: "Keypoint jitter",
    kind: "monitor",
    severity: "info",
    question: "How much do keypoints shake from frame to frame?",
    rule: "Median over frames and joints of the second difference of the world keypoints, in mm per frame squared, tracked per pipeline generation. A candidate is raised above the generation's 95th percentile.",
    params: { unit: "mm per frame squared", candidate_percentile: 95 },
    why: "Jitter compares pipelines and tracks drift. Mono hands shake about twice as much as current hands.",
    gaming: "There is no ground truth for jitter, so it cannot say which episodes are wrong. It stays a monitor with no disposition.",
    disposition: "none",
    dispositionDetail: "Monitor only, reported per generation.",
    implementation: "pipeline/shipgate/checks/jitter.py",
    floor: { defectId: "joint_noise", checkId: "jitter", budget: "5% of clean episodes", summary: "2 mm of added noise is caught on every current episode and on 83% of mono episodes" },
  },
  {
    id: "idle",
    name: "Idle candidates",
    kind: "monitor",
    severity: "minor",
    question: "Are there long spans where neither hand moves?",
    rule: "Spans of at least 2 s in which both wrists move less than 3 cm/s net over a 1 s window and the fingers move less than 2 cm/s relative to the wrist. A candidate is raised when such spans cover more than 20% of frames.",
    params: { min_span_s: 2, wrist_speed_mps: 0.03, finger_speed_mps: 0.02, max_frame_share: 0.2 },
    why: "Idle time is paid for and teaches nothing. The spans audited so far were fine manipulation with still wrists, so this is a review queue of unknown precision.",
    gaming: "A slow wave of the hands defeats a speed threshold. Only a look at the clip settles it.",
    disposition: "review",
    dispositionDetail: "Queue for review.",
    implementation: "pipeline/shipgate/checks/idle.py",
    frameMetric: "idle_strict_frac",
  },
  {
    id: "annotations",
    name: "Annotation coverage",
    kind: "monitor",
    severity: "minor",
    question: "Does the episode carry useful language annotations?",
    rule: "A candidate is raised when an episode has zero annotation spans, or a single span that covers the whole episode.",
    params: { min_spans: 1 },
    why: "Language conditioned training needs spans that describe sub steps. Active flagship clips carry none, and every mono episode carries one sentence for the whole clip.",
    gaming: "Any text passes a presence check. Coverage and span count are the minimum, and only a review says whether the text matches the clip.",
    disposition: "none",
    dispositionDetail: "Report only.",
    implementation: "pipeline/shipgate/checks/annotations.py",
  },
  {
    id: "metadata",
    name: "Metadata contract",
    kind: "monitor",
    severity: "minor",
    question: "Does the episode carry the metadata the EgoVerse contract asks for?",
    rule: "A candidate is raised when task_name is a placeholder such as debug, when the operator, lab or scene field is missing, or when schema_version is absent.",
    params: { placeholder_values: "debug" },
    why: "Without schema_version the validator treats an episode as legacy and downgrades every metadata problem to a warning. The real task then lives only in the database row.",
    gaming: "Filling fields with defaults passes a presence check. The placeholder list catches the known defaults.",
    disposition: "none",
    dispositionDetail: "Report only.",
    implementation: "pipeline/shipgate/checks/metadata.py",
  },
];

function wilsonRounded(k, n) {
  const w = wilson(k, n);
  return { rate: round(w.rate, 4), ciLow: round(w.ciLow, 4), ciHigh: round(w.ciHigh, 4), method: "wilson" };
}

const checks = CHECKS.map((c) => {
  const flaggedBy = c.flaggedBy ?? ((e) => e.flags.includes(c.id) || e.monitors.includes(c.id));
  const gens = c.generations ?? ["current", "legacy", "mono"];
  const byGeneration = {};
  for (const g of gens) {
    const pool = episodes.filter((e) => e.generation === g);
    const flagged = pool.filter(flaggedBy);
    const entry = { episodes: pool.length, flagged: flagged.length, interval: wilsonRounded(flagged.length, pool.length) };
    if (c.frameMetric) {
      const total = pool.reduce((s, e) => s + e.frames, 0);
      const hit = pool.reduce((s, e) => s + (e.metrics[c.frameMetric] ?? 0) * e.frames, 0);
      entry.frameShare = round(hit / total, 5);
    }
    byGeneration[g] = entry;
  }
  const flaggedAll = episodes.filter(flaggedBy);
  const out = {
    id: c.id,
    name: c.name,
    kind: c.kind,
    severity: c.severity,
    question: c.question,
    rule: c.rule,
    params: c.params,
    why: c.why,
    gaming: c.gaming,
    disposition: c.disposition,
    dispositionDetail: c.dispositionDetail,
    implementation: c.implementation,
    results: {
      byGeneration,
      activeFlagged: flaggedAll.filter((e) => e.active === true).length,
      randomActiveFlagged: flaggedAll.filter((e) => e.inRandomActiveBatch).length,
    },
  };
  if (c.floor) {
    const pts = benchResults.filter((r) => r.defectId === c.floor.defectId && r.checkId === c.floor.checkId);
    const unit = DEFECTS.find((d) => d.id === c.floor.defectId).unit;
    out.floor = {
      defectId: c.floor.defectId,
      budget: c.floor.budget,
      points: pts.map((r) => ({ generation: r.generation, size: r.size, unit, recall: r.recall, n: r.n })),
      summary: c.floor.summary,
    };
  }
  if (RUBRIC[c.id]) out.audit = auditSummary(c.id);
  const examples = [...flaggedAll].sort((a, b) => Number(b.hasDetail) - Number(a.hasDetail) || Number(b.active) - Number(a.active));
  out.exampleEpisodeIds = examples.slice(0, 4).map((e) => e.id);
  return out;
});

/* ------------------------------------------------------------------------------------------ */
/* Batch report                                                                               */
/* ------------------------------------------------------------------------------------------ */

const SPEC_RULES = {
  critical: ["hand_out_of_view", "placeholder_head_pose", "slam_jump", "wrist_teleport", "derived_streams", "zero_rows"],
  major: ["skeleton_break"],
};
const specText = `# Ship spec for egocentric manipulation deliveries (MOCK DATA)
id: egocentric-manipulation
version: v1
applies_to: one random draw of active episodes per delivery

ship_rule:
  statistic: share of episodes failing any critical rule
  max_critical_rate: 0.05
  confidence: 0.95
  method: one sided Wilson upper bound
  ship_when: upper_bound <= max_critical_rate

critical_rules:
  - hand_out_of_view
  - placeholder_head_pose
  - slam_jump
  - wrist_teleport
  - derived_streams
  - zero_rows

major_rules:
  - skeleton_break        # counts as critical until a reviewer clears it

dispositions:
  hand_out_of_view: trim flagged frames plus 15 either side, drop above 20% of frames
  placeholder_head_pose: mark, hold from egocentric action deliveries
  slam_jump: split at the jump, or trim the action chunks that span it
  wrist_teleport: trim the step plus 15 frames either side
  skeleton_break: review
  derived_streams: drop
  zero_rows: drop

stability:
  bootstrap_reps: 10000
  planning_true_rates: [0.01, 0.02, 0.03, 0.04]
`;
const spec = {
  id: "egocentric-manipulation",
  version: "v1",
  criticalRules: SPEC_RULES.critical,
  majorRules: SPEC_RULES.major,
  maxCriticalRate: 0.05,
  confidence: 0.95,
  method: "one sided Wilson upper bound",
  text: specText,
};

const batchEps = episodes.filter((e) => e.inRandomActiveBatch);
const rules = [...SPEC_RULES.critical, ...SPEC_RULES.major];
const failing = (e) => e.flags.some((f) => rules.includes(f));
const beforeFlagged = batchEps.filter(failing).length;
const hours = (eps) => eps.reduce((s, e) => s + e.seconds, 0) / 3600;
const batchHours = hours(batchEps);

const held = batchEps.filter((e) => e.flags.includes("placeholder_head_pose"));
const underReview = batchEps.filter((e) => e.flags.includes("skeleton_break") && !e.flags.includes("placeholder_head_pose"));
const trimmedHand = batchEps.filter((e) => e.flags.includes("hand_out_of_view"));
const slamEps = batchEps.filter((e) => e.flags.includes("slam_jump"));
const trimHours = trimmedHand.reduce((s, e) => s + ((e.metrics.oov_frac_max * e.frames + 30) / FPS) / 3600, 0);
const slamHours = slamEps.length * (100 / FPS / 3600);
// skeleton breaks that are not also trimmed for another critical rule stay failing until reviewed
const stillFailing = underReview.filter((e) => !e.flags.some((f) => SPEC_RULES.critical.includes(f)));
const nAfter = batchEps.length - held.length;
const beforeDecision = decide(beforeFlagged, batchEps.length, spec.maxCriticalRate, spec.confidence);
const afterDecision = decide(stillFailing.length, nAfter, spec.maxCriticalRate, spec.confidence);
const hoursHeld = hours(held) + hours(stillFailing);
const hoursRemoved = trimHours + slamHours;

const batch = {
  batchId: "random-active-153",
  description: `${batchEps.length} active episodes drawn at random from the bucket with seed 7, ${batchEps.filter((e) => e.prefix === "freeform").length} freeform and ${batchEps.filter((e) => e.prefix === "flagship").length} flagship. Placeholder head pose episodes are held from the delivery, so the rate after dispositions is over the ${nAfter} episodes that remain.`,
  n: batchEps.length,
  hours: round(batchHours, 3),
  spec,
  before: {
    flagged: beforeFlagged,
    interval: wilsonRounded(beforeFlagged, batchEps.length),
    upperBound: round(beforeDecision.upperBound, 4),
    decision: beforeDecision.decision,
    byRule: rules.map((id) => ({ checkId: id, flagged: batchEps.filter((e) => e.flags.includes(id)).length })),
  },
  dispositions: [
    { checkId: "placeholder_head_pose", action: "mark", episodes: held.length, hoursRemoved: 0, detail: "Marked as not egocentric trajectories and held from this delivery." },
    { checkId: "hand_out_of_view", action: "trim", episodes: trimmedHand.length, hoursRemoved: round(trimHours, 4), detail: "Flagged frames trimmed with 15 frames either side. None exceeded the 20% drop limit." },
    { checkId: "slam_jump", action: "trim", episodes: slamEps.length, hoursRemoved: round(slamHours, 4), detail: "Split at the jump. The 100 frame action chunks that span it are removed." },
    { checkId: "wrist_teleport", action: "trim", episodes: batchEps.filter((e) => e.flags.includes("wrist_teleport")).length, hoursRemoved: 0, detail: "Same frame as the SLAM jump, already removed by that split." },
    { checkId: "skeleton_break", action: "review", episodes: underReview.length, hoursRemoved: 0, detail: `Queued for review. ${stillFailing.length} have no other flag and keep failing until a reviewer clears them.` },
  ],
  after: {
    flagged: stillFailing.length,
    interval: wilsonRounded(stillFailing.length, nAfter),
    upperBound: round(afterDecision.upperBound, 4),
    decision: afterDecision.decision,
    hoursShippable: round(batchHours - hoursHeld - hoursRemoved, 3),
    hoursHeld: round(hoursHeld, 3),
  },
  stability: {
    flipProbability: round(flipProbabilityBootstrap(stillFailing.length, nAfter, spec.maxCriticalRate, spec.confidence, 10000, 2026), 4),
    bootstrapReps: 10000,
    sampleSizes: [0.01, 0.02, 0.03, 0.04].map((p) => ({ trueRate: p, n: sampleSizeFor(p, spec.maxCriticalRate, spec.confidence) })),
  },
  episodeIds: batchEps.map((e) => e.id),
};

/* ------------------------------------------------------------------------------------------ */
/* Funnel, QA reproduction, meta                                                              */
/* ------------------------------------------------------------------------------------------ */

const funnel = {
  stages: [
    { id: "bucket", label: "Reached the bucket", hours: 1937.5, ciLow: 1858, ciHigh: 2009, note: "Processed episodes plus videos that never became an episode.", source: "bucket inventory, 300 random zarr directories per prefix, 25 measured orphan videos" },
    { id: "episodes", label: "Processed into episodes", hours: 1600.5, ciLow: 1523, ciHigh: 1660, episodes: 94781, note: "Flagship, freeform and mono zarr episodes.", source: "bucket inventory and the mono episode index" },
    { id: "active", label: "Active in the database", hours: 819.6, ciLow: 776, ciHigh: 862, episodes: 41617, note: "Flagship and freeform rows that are active. The mono subset is not registered.", source: "Research Workbench facets, count only queries" },
    { id: "shippable", label: "Pass the gate after dispositions", hours: 747.7, ciLow: 699, ciHigh: 793, note: "Active hours minus held, trimmed and dropped hours, at the random batch's rates.", source: "batch.json applied to the active hours" },
  ],
  losses: [
    { id: "videos_only", label: "Videos with no episode", hours: 337, ciLow: 326, ciHigh: 349, note: "Freeform videos from November 2025 to January 2026 that were never processed." },
    { id: "mono_unregistered", label: "Mono subset not registered", hours: 200.5, note: "Exact from the mono index. None of 444 sampled mono episodes is in the database." },
    { id: "not_active", label: "Flagship and freeform not active", hours: 580.4, ciLow: 532, ciHigh: 627, note: "Removed or never registered. The README notes that poorer episodes were replaced." },
    { id: "placeholder_held", label: "Placeholder head pose, held", hours: 69, ciLow: 41, ciHigh: 104, note: "8.4% of active freeform hours carry a constant head pose." },
    { id: "trimmed", label: "Frames trimmed by dispositions", hours: 0.9, ciLow: 0.3, ciHigh: 2.1, note: "Hands outside the image and SLAM jumps, with margins." },
    { id: "review", label: "Held for skeleton review", hours: 2, ciLow: 0.6, ciHigh: 4.8, note: "Episodes whose only flag is a skeleton break." },
  ],
  caveats: [
    "Bucket hours are estimates from 300 random zarr directories per prefix, so each carries a sampling interval.",
    "Video-only hours come from 25 measured videos, because file size predicts duration poorly (correlation 0.32).",
    "The database does not expose frame totals, so active hours are active counts times the sampled mean duration.",
    "Losses inside the active hours apply the random batch's flag rates to all active hours.",
    "Every Mecka row carries the default evaluation values, so the database's own success field cannot stand in for quality.",
  ],
};

const qaReproduction = {
  episodes: 144,
  fields: [
    { field: "max_cam_step_m", definition: "largest frame to frame head translation", matched: 144, maxAbsDiff: 0 },
    { field: "max_cam_rot_deg", definition: "largest frame to frame head rotation, as a geodesic angle", matched: 144, maxAbsDiff: 2.842e-14 },
    { field: "max_wrist_step_m", definition: "largest frame to frame move of keypoint 0 over both hands", matched: 144, maxAbsDiff: 0 },
    { field: "zero_hand_frames", definition: "frames where either hand's keypoints are all zero", matched: 144, maxAbsDiff: 0 },
    { field: "frozen_cam_frames", definition: "frames whose head pose exactly repeats the previous frame", matched: 144, maxAbsDiff: 0 },
    { field: "glitch_frames", definition: "frames where the head moves more than 0.05 m or turns more than 10 degrees in one frame, the only exact match among 1,006 rule variants", matched: 144, maxAbsDiff: 0 },
  ],
  blindSpots: [
    { title: "The glitch rule never looks at the hands", detail: "A wrist teleport is recorded in max_wrist_step_m but not counted in glitch_frames." },
    { title: "zero_hand_frames cannot fire", detail: "The pipeline fills a lost hand instead of leaving it empty, so the field is 0 on all 6,976 mono episodes." },
    { title: "No QA on the registered episodes", detail: "The block exists only on mono episodes, which are not in the database. The 41,617 active flagship and freeform rows carry no QA fields." },
  ],
  indexStats: { episodes: 6976, hours: 200.54, glitchNonzero: 1671, zeroHandNonzero: 0, frozenCamNonzero: 0 },
};

const curMono = episodes.filter((e) => e.generation !== "legacy");
const anyOov = curMono.filter((e) => e.metrics.oov_frac_max > 0).length;
const oovFlag = curMono.filter((e) => e.flags.includes("hand_out_of_view")).length;
const currentEps = episodes.filter((e) => e.generation === "current");
const ph = currentEps.filter((e) => e.flags.includes("placeholder_head_pose"));
const phW = wilson(ph.length, currentEps.length);
const pc = (x) => `${(100 * x).toFixed(1)}%`;
const byGen = (g) => episodes.filter((e) => e.generation === g).length;

const meta = {
  generatedAt: "2026-12-18T17:45:00Z",
  gitSha: "mock",
  dataset: {
    name: "EgoVerse",
    lab: "mecka",
    license: "CC BY-SA 4.0",
    sources: [
      { label: "EgoVerse repository (GaTech-RL2/EgoVerse)", url: "https://github.com/GaTech-RL2/EgoVerse" },
      { label: "Egoverse Explorer by Mecka", url: "https://partners.mecka.ai/egoverse" },
      { label: "EgoVerse data contributor guide", url: "https://github.com/GaTech-RL2/EgoVerse/blob/main/CONTRIBUTING_DATA.md" },
      { label: "CC BY-SA 4.0 licence", url: "https://creativecommons.org/licenses/by-sa/4.0/" },
    ],
  },
  snapshot: { bucketListedAt: "2026-12-16", workbenchQueriedAt: "2026-12-18T17:32:00Z" },
  sample: {
    total: episodes.length,
    byGeneration: { current: byGen("current"), legacy: byGen("legacy"), mono: byGen("mono") },
    activeInDb: episodes.filter((e) => e.active === true).length,
    randomActiveBatch: batchEps.length,
    description: `${episodes.length} of Mecka's processed EgoVerse episodes. 49 are spread over the explorer listing, 200 freeform and 100 flagship directories were drawn at random from the bucket with seed 7, and 144 mono episodes are the 34 with the largest stored qa values plus 110 drawn at random.`,
  },
  headlines: [
    {
      id: "coverage",
      looksPerfect: "Hand tracking coverage",
      looksPerfectValue: `100% on all ${curMono.length} current and mono episodes`,
      source: "zarr arrays, no empty hand row in any current or mono episode",
      reality: `A hand with full keypoints projects entirely outside the camera image in ${anyOov} of ${curMono.length} episodes, ${oovFlag} of them on more than 1% of frames. Some are filled hands, some are a hand covering the lens at the end of a clip.`,
      realityValue: `${anyOov} of ${curMono.length} episodes`,
      checkId: "hand_out_of_view",
      exampleEpisodeId: "692ee089952b26f4cc71a4c4",
    },
    {
      id: "mecka_qa",
      looksPerfect: "Mecka's QA, zero_hand_frames",
      looksPerfectValue: `0 on all ${qaReproduction.indexStats.episodes.toLocaleString("en-US")} mono episodes`,
      source: "the qa block stored on every mono episode",
      reality: "The field cannot fire, because the pipeline fills lost hands. glitch_frames ignores the hands, since it reproduces exactly as a head step over 5 cm or 10 degrees.",
      realityValue: `6 of 6 fields reproduced on ${qaReproduction.episodes} of ${qaReproduction.episodes} episodes`,
      checkId: "mecka_qa",
      exampleEpisodeId: "6a60e79479b2f42cb4cd4f61",
    },
    {
      id: "validator",
      looksPerfect: "The EgoVerse validator",
      looksPerfectValue: `passes all ${currentEps.length} current episodes`,
      source: "egomimic/rldb/zarr/validate.py",
      reality: `${ph.length} of ${currentEps.length} current episodes store one constant placeholder head pose on every frame, and ${ph.filter((e) => e.active).length} of them are active in the database.`,
      realityValue: `${ph.length} of ${currentEps.length} (${pc(phW.rate)}, ${pc(phW.ciLow)} to ${pc(phW.ciHigh)})`,
      checkId: "placeholder_head_pose",
      exampleEpisodeId: "696bc9032c7243cd72c85139",
    },
  ],
};

/* ------------------------------------------------------------------------------------------ */
/* Write                                                                                      */
/* ------------------------------------------------------------------------------------------ */

const rows = episodes.map(({ _, ...row }) => row);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "episodes"), { recursive: true });
mkdirSync(join(OUT, "frames"), { recursive: true });
const write = (rel, value) => writeFileSync(join(OUT, rel), `${JSON.stringify(value, null, 1)}\n`);

write("meta.json", meta);
write("checks.json", checks);
writeFileSync(join(OUT, "episodes.json"), `${JSON.stringify(rows)}\n`);
write("batch.json", batch);
write("funnel.json", funnel);
write("benchmark.json", benchmark);
write("audit.json", audit);
write("qa_reproduction.json", qaReproduction);
for (const d of details) writeFileSync(join(OUT, "episodes", `${d.id}.json`), `${JSON.stringify(d)}\n`);
for (const f of frames) writeFileSync(join(OUT, "frames", f.file), f.svg);
writeFileSync(
  join(OUT, "README.md"),
  "# Mock data\n\nGenerated by `npm run mock:generate` (web/scripts/make-mock-data.mjs). These files follow the data contract in web/src/data/types.ts, with shapes and magnitudes taken from the research findings, but they are not pipeline output. Frames are SVG stand-ins, not EgoVerse images.\n",
);

console.log(
  `mock data: ${rows.length} episodes, ${details.length} details, ${auditShuffled.length} audit items, ${frames.length} frames; ` +
    `batch ${beforeFlagged}/${batchEps.length} before (${beforeDecision.decision}), ${stillFailing.length}/${nAfter} after (${afterDecision.decision})`,
);
