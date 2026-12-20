/**
 * Labels for EpisodeRow.metrics keys. The pipeline chooses the keys; anything not listed here is
 * still shown, with a label and unit guessed from the key's suffix.
 */
import { int, num, pct } from "../lib/format";

export interface MetricLabel {
  label: string;
  format: (v: number) => string;
}

const m = (v: number) => `${num(v, v < 0.1 ? 3 : 2)} m`;
const deg = (v: number) => `${num(v, 1)} degrees`;
const share = (v: number) => pct(v, 1);
const sec = (v: number) => `${num(v, 1)} s`;

export const METRIC_LABELS: Record<string, MetricLabel> = {
  head_max_step_m: { label: "Largest head step in one frame", format: m },
  head_max_rot_deg: { label: "Largest head rotation in one frame", format: deg },
  max_wrist_step_m: { label: "Largest wrist step in one frame", format: m },
  head_speed_p99_mps: { label: "Head speed, 99th percentile", format: (v) => `${num(v, 2)} m/s` },
  head_angvel_p99_dps: { label: "Head rotation speed, 99th percentile", format: (v) => `${num(v, 1)} degrees/s` },
  oov_frac_max: { label: "Frames with a hand outside the image, worse hand", format: share },
  oov_longest_s: { label: "Longest run with a hand outside the image", format: sec },
  bone_break_frac: { label: "Frames with a bone off by 25% and 1 cm, worse hand", format: share },
  jitter_mm: { label: "Keypoint jitter, worse hand", format: (v) => `${num(v, 2)} mm per frame squared` },
  idle_strict_frac: { label: "Frames in strict idle spans", format: share },
  idle_longest_s: { label: "Longest strict idle span", format: sec },
  annotation_spans: { label: "Annotation spans", format: (v) => int(v) },
  zero_row_frac: { label: "Frames with an all-zero hand row", format: share },
  hand_len_cm: { label: "Hand length", format: (v) => `${num(v, 1)} cm` },
  duration_gap_s: { label: "Recorded duration minus kept frames", format: sec },
};

function humanize(key: string): string {
  const words = key
    .replace(/_(m|deg|frac|s|mps|dps|cm|mm|px)$/, "")
    .split("_")
    .filter(Boolean)
    .join(" ");
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/** Label and formatter for any metric key. */
export function metricLabel(key: string): MetricLabel {
  const known = METRIC_LABELS[key];
  if (known) return known;
  let format: (v: number) => string = (v) => (Number.isInteger(v) ? int(v) : num(v, Math.abs(v) < 1 ? 3 : 2));
  if (/_frac$|_share$|_rate$/.test(key)) format = share;
  else if (/_deg$/.test(key)) format = deg;
  else if (/_m$/.test(key)) format = m;
  else if (/_s$/.test(key)) format = sec;
  else if (/_mps$/.test(key)) format = (v) => `${num(v, 2)} m/s`;
  else if (/_cm$/.test(key)) format = (v) => `${num(v, 1)} cm`;
  return { label: humanize(key), format };
}

/** How each field of Mecka's stored qa block lines up with the gate. */
export const QA_FIELD_VIEW: Record<string, { checkId?: string; metric?: string; note: string }> = {
  max_cam_step_m: { checkId: "slam_jump", metric: "head_max_step_m", note: "The gate flags a step only when the wrists stay still relative to the camera." },
  max_cam_rot_deg: { checkId: "slam_jump", metric: "head_max_rot_deg", note: "Same confirmation in the camera frame applies to rotations." },
  max_wrist_step_m: { checkId: "wrist_teleport", metric: "max_wrist_step_m", note: "Recorded by the block, but no qa field counts it." },
  zero_hand_frames: { checkId: "hand_out_of_view", metric: "oov_frac_max", note: "Lost hands are filled, so the gate checks where each hand projects instead." },
  frozen_cam_frames: { checkId: "placeholder_head_pose", note: "Counts exact repeats of the previous frame. The gate checks for one pose on every frame." },
  glitch_frames: { checkId: "slam_jump", note: "Counts head steps only. The hands are never consulted." },
};
