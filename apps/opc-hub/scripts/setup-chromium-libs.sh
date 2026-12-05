#!/usr/bin/env bash
# 无需 sudo 的 Chromium 运行库准备。
#
# Playwright 缓存里的 Chromium 在精简 Linux 上通常缺 libnspr4 / libnss3 / libasound。
# 本脚本用 apt-get download + dpkg-deb -x 解压到用户缓存，不修改系统目录。
#
# 用法：
#   bash scripts/setup-chromium-libs.sh
#   OPC_CHROME_LIBS_DIR=/tmp/chrome-libs bash scripts/setup-chromium-libs.sh
set -euo pipefail

CACHE="${OPC_CHROME_LIBS_DIR:-$HOME/.cache/opc-hub/chromium-libs}"
LIBDIR="$CACHE/root/usr/lib/x86_64-linux-gnu"
REQUIRED=(libnspr4.so libnss3.so libnssutil3.so libsmime3.so libasound.so.2)

log() { printf '[chromium-libs] %s\n' "$*" >&2; }
fail() { printf '[chromium-libs] ERROR: %s\n' "$*" >&2; exit 1; }

if [ "$(uname -s)" != "Linux" ]; then
  log "非 Linux，跳过（当前 $(uname -s)）"
  exit 0
fi

check_all() {
  local name
  for name in "${REQUIRED[@]}"; do
    [ -e "$LIBDIR/$name" ] || return 1
  done
  return 0
}

if check_all; then
  log "已就绪：$LIBDIR"
  printf '%s\n' "$LIBDIR"
  exit 0
fi

command -v apt-get >/dev/null 2>&1 || fail "需要 apt-get（Debian/Ubuntu）"
command -v dpkg-deb >/dev/null 2>&1 || fail "需要 dpkg-deb"

TMPDIR_LIBS="$(mktemp -d "${TMPDIR:-/tmp}/opc-chrome-libs.XXXXXX")"
cleanup() { rm -rf "$TMPDIR_LIBS"; }
trap cleanup EXIT

log "下载运行库到临时目录：$TMPDIR_LIBS"
(
  cd "$TMPDIR_LIBS"
  apt-get download -qq libnspr4 libnss3 >/dev/null
  if ! apt-get download -qq libasound2t64 >/dev/null 2>&1; then
    apt-get download -qq libasound2 >/dev/null
  fi
)

mkdir -p "$CACHE/root"
for deb in "$TMPDIR_LIBS"/*.deb; do
  dpkg-deb -x "$deb" "$CACHE/root"
done

check_all || fail "解压后仍缺少运行库：$LIBDIR"
log "已就绪：$LIBDIR"
printf '%s\n' "$LIBDIR"
