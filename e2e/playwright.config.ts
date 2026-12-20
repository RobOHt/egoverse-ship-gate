import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASE_URL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4173/egoverse-ship-gate/";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npx vite preview --config web/vite.config.ts --host 127.0.0.1 --port 4173 --strictPort",
        cwd: REPO_ROOT,
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
      },
});
