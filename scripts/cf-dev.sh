#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

# Reap stale wrangler subtrees from THIS project.
# Repeated launches leave orphaned node + workerd + esbuild children that leak
# into swap (this project's root cause for swap exhaustion).
# Patterns target the spawned processes, never this script's own command line.
pkill -f 'wrangler-dist/cli.js'                2>/dev/null || true
pkill -f 'wrangler/node_modules/.*workerd'     2>/dev/null || true
pkill -f 'wrangler/node_modules/.*esbuild'     2>/dev/null || true

exec wrangler pages dev dist \
  --compatibility-date=2026-06-21 \
  --d1 DB=kotecash-db \
  --ip 0.0.0.0 \
  --port 8788
