#!/bin/bash
# =============================================================================
# export-chromium-cache.sh — Export Playwright Chromium cache as zip files
# =============================================================================
# Run this script on an INTERNET-CONNECTED machine to download the Chromium
# binaries and package them into zip archives for offline Docker builds.
#
# Playwright requires TWO browser components:
#   - chromium (chrome-linux64)     — full browser for headed/headless mode
#   - chrome-headless-shell         — lightweight headless-only binary
#
# This script produces two files in docker/browser-test/chromium-cache/:
#   - chrome-linux64.zip               — contains the chromium-XXXX/ directory
#   - chrome-headless-shell-linux64.zip  — contains the chromium_headless_shell-XXXX/ directory
#
# Usage:
#   ./scripts/export-chromium-cache.sh
#
# Prerequisites:
#   - Node.js >= 18 and npm installed on the host
#   - zip utility available
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CACHE_DIR="$PROJECT_ROOT/docker/browser-test/chromium-cache"
WORK_DIR=$(mktemp -d)

trap 'rm -rf "$WORK_DIR"' EXIT

echo "==> Installing Playwright in temp directory..."
cd "$WORK_DIR"
npm init -y --silent >/dev/null
npm install playwright @playwright/test --silent

echo "==> Downloading Chromium (browser + headless shell)..."
npx playwright install chromium

# Playwright stores browsers under ~/.cache/ms-playwright/ by default.
PW_CACHE="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"

if [ ! -d "$PW_CACHE" ]; then
    echo "ERROR: Playwright browser cache not found at $PW_CACHE"
    exit 1
fi

echo "==> Cache contents:"
ls -d "$PW_CACHE"/*/

mkdir -p "$CACHE_DIR"

# ---- Package chromium (chrome-linux64) ----
# Playwright stores browsers as: chromium-REVISION/chrome-linux64/chrome
# The Dockerfile extracts the zip into a versioned wrapper dir at build time,
# so we zip only the inner chrome-linux64/ directory (flat, no versioned parent).
CHROMIUM_DIR=$(ls -d "$PW_CACHE"/chromium-*/ 2>/dev/null | grep -v headless | head -1)
if [ -n "$CHROMIUM_DIR" ] && [ -d "$CHROMIUM_DIR/chrome-linux64" ]; then
    echo "==> Packaging chromium from: $CHROMIUM_DIR/chrome-linux64"
    cd "$CHROMIUM_DIR"
    zip -qr "$CACHE_DIR/chrome-linux64.zip" "chrome-linux64"
    echo "    Created: chrome-linux64.zip ($(du -h "$CACHE_DIR/chrome-linux64.zip" | cut -f1))"
else
    echo "WARNING: chromium chrome-linux64 directory not found in $PW_CACHE"
fi

# ---- Package chrome-headless-shell ----
# Same approach: zip only the inner chrome-headless-shell-linux64/ directory.
HEADLESS_DIR=$(ls -d "$PW_CACHE"/chromium_headless_shell-*/ 2>/dev/null | head -1)
if [ -n "$HEADLESS_DIR" ] && [ -d "$HEADLESS_DIR/chrome-headless-shell-linux64" ]; then
    echo "==> Packaging chrome-headless-shell from: $HEADLESS_DIR/chrome-headless-shell-linux64"
    cd "$HEADLESS_DIR"
    zip -qr "$CACHE_DIR/chrome-headless-shell-linux64.zip" "chrome-headless-shell-linux64"
    echo "    Created: chrome-headless-shell-linux64.zip ($(du -h "$CACHE_DIR/chrome-headless-shell-linux64.zip" | cut -f1))"
else
    echo "WARNING: chromium_headless_shell chrome-headless-shell-linux64 directory not found in $PW_CACHE"
fi

echo ""
echo "==> Done. Offline cache files:"
ls -lh "$CACHE_DIR"/*.zip 2>/dev/null || echo "    (no zip files created)"
echo ""
echo "Next: rebuild the browser-test image (no internet needed for Chromium):"
echo "    docker compose build browser-test"
