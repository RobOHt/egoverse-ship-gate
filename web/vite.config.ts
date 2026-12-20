/// <reference types="vitest/config" />
import { cpSync, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const webDir = fileURLToPath(new URL(".", import.meta.url));
const mockDir = join(webDir, "mock-data");

/** GitHub Pages serves the site from /egoverse-ship-gate/. Set here, not through an env var. */
const BASE = "/egoverse-ship-gate/";

const MIME: Record<string, string> = {
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

/**
 * `--mode mock` runs the app on web/mock-data without touching web/public/data.
 * The dev server answers data/* requests from the mocks, and a build replaces dist/data with them.
 * (`npm run mock:use` is the other switch: it copies the mocks into an empty public/data.)
 */
function mockData(): Plugin {
  let outDir = "";
  return {
    name: "shipgate-mock-data",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        const prefix = `${BASE}data/`;
        if (!url.startsWith(prefix)) return next();
        const rel = decodeURIComponent(url.slice(prefix.length));
        const file = normalize(join(mockDir, rel));
        if (!file.startsWith(mockDir + sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end("not found");
          return;
        }
        res.setHeader("Content-Type", MIME[extname(file).toLowerCase()] ?? "application/octet-stream");
        res.setHeader("Cache-Control", "no-store");
        res.end(readFileSync(file));
      });
    },
    closeBundle() {
      const target = join(outDir, "data");
      rmSync(target, { recursive: true, force: true });
      cpSync(mockDir, target, { recursive: true });
    },
  };
}

export default defineConfig(({ mode }) => ({
  root: webDir,
  base: BASE,
  plugins: [react(), mode === "mock" ? mockData() : null],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    reportCompressedSize: true,
  },
  server: { port: 5173 },
  preview: { port: 4173, strictPort: true },
  test: {
    root: webDir,
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
}));
