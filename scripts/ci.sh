#!/usr/bin/env bash
# Full local verification: Python pipeline tests, TypeScript checks, Vitest unit and contract
# tests, production Vite build, and Playwright end-to-end tests.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -x "pipeline/.venv/Scripts/python.exe" ]; then
  PY="pipeline/.venv/Scripts/python.exe"
elif [ -x "pipeline/.venv/bin/python" ]; then
  PY="pipeline/.venv/bin/python"
else
  PY="python3"
fi

echo "==> Python pytest"
(cd pipeline && "../$PY" -m pytest)

echo "==> TypeScript typecheck"
npm run typecheck

echo "==> Vitest unit and data contract tests"
npm test

echo "==> Production build"
npm run build

echo "==> Playwright E2E tests"
npm run e2e

echo "All checks passed."
