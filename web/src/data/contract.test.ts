import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AuditSet, BatchReport, Benchmark, Check, EpisodeDetail, EpisodeRow, Meta } from "./types";
import { crossCheck, FILE_VALIDATORS, validators } from "./validate";

const webDir = fileURLToPath(new URL("../..", import.meta.url));
const dataDir = resolve(webDir, "public", "data");

function readJson<T>(rel: string): T {
  const full = join(dataDir, rel);
  expect(existsSync(full), `missing data file ${rel}`).toBe(true);
  return JSON.parse(readFileSync(full, "utf8")) as T;
}

describe("published pipeline data contract", () => {
  const loaded: Record<string, unknown> = {};

  for (const [file, validate] of Object.entries(FILE_VALIDATORS)) {
    it(`${file} passes contract validation with zero errors or warnings`, () => {
      const value = readJson<unknown>(file);
      loaded[file] = value;
      const issues = validate(value);
      expect(issues, issues.map((i) => `${i.level} ${i.path}: ${i.message}`).join("\n")).toEqual([]);
    });
  }

  it("cross-file references are consistent", () => {
    const problems = crossCheck({
      meta: readJson<Meta>("meta.json"),
      checks: readJson<Check[]>("checks.json"),
      episodes: readJson<EpisodeRow[]>("episodes.json"),
      batch: readJson<BatchReport>("batch.json"),
      benchmark: readJson<Benchmark>("benchmark.json"),
      audit: readJson<AuditSet>("audit.json"),
    });
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("every episodes/<id>.json matches EpisodeDetail and aligns with episodes.json hasDetail", () => {
    const episodes = readJson<EpisodeRow[]>("episodes.json");
    const detailDir = join(dataDir, "episodes");
    const files = readdirSync(detailDir).filter((f) => f.endsWith(".json"));
    const fileIds = new Set(files.map((f) => f.replace(/\.json$/, "")));
    const expectedIds = new Set(episodes.filter((e) => e.hasDetail).map((e) => e.id));

    expect([...fileIds].sort()).toEqual([...expectedIds].sort());

    const missingImages: string[] = [];
    for (const file of files) {
      const detail = readJson<EpisodeDetail>(`episodes/${file}`);
      const issues = validators.episodeDetail(detail);
      expect(issues, `${file}: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`).toEqual([]);

      for (const kf of detail.keyframes) {
        const imgPath = join(dataDir, kf.image);
        if (!existsSync(imgPath) || statSync(imgPath).size === 0) {
          missingImages.push(`${file} -> ${kf.image}`);
        }
      }
    }
    expect(missingImages, `missing keyframe images:\n${missingImages.join("\n")}`).toEqual([]);
  });

  it("every image referenced in audit.json exists and is non-empty", () => {
    const audit = readJson<AuditSet>("audit.json");
    const missing: string[] = [];
    for (const item of audit.items) {
      for (const rel of item.images) {
        const full = join(dataDir, rel);
        if (!existsSync(full) || statSync(full).size === 0) {
          missing.push(`${item.id} -> ${rel}`);
        }
      }
    }
    expect(missing, `missing audit images:\n${missing.join("\n")}`).toEqual([]);
  });

  it("contains no operator id or person-level keys in episode rows", () => {
    const episodes = readJson<EpisodeRow[]>("episodes.json");
    const forbidden = /operator|collector|worker|person|email/i;
    for (const ep of episodes) {
      for (const key of Object.keys(ep)) {
        expect(forbidden.test(key), `unexpected key ${key} on episode ${ep.id}`).toBe(false);
      }
      for (const key of Object.keys(ep.metrics)) {
        expect(forbidden.test(key), `unexpected metric key ${key} on episode ${ep.id}`).toBe(false);
      }
    }
  });
});
