#!/usr/bin/env bash
# Build the site into web/dist and publish it to the gh-pages branch without touching main.
set -euo pipefail

cd "$(dirname "$0")/.."

npm run build
touch web/dist/.nojekyll

rm -rf .cache/deploy
mkdir -p .cache/deploy
cp -r web/dist/. .cache/deploy/

cd .cache/deploy
git init -q -b gh-pages
git config core.autocrlf false
git add -A
git -c user.name="Robin Zhong" -c user.email="robinzhongsh2@gmail.com" commit -q -m "Deploy $(date -u +%Y-%m-%dT%H:%MZ)"
git push -q -f https://github.com/RobOHt/egoverse-ship-gate.git gh-pages

echo "deployed"
