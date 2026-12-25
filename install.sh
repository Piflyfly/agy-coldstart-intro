#!/usr/bin/env bash
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
DST="${HOME}/.gemini/config/plugins/agy-coldstart-intro"

echo "[AGY Cold-Start Intro] Installing to ${DST}..."
mkdir -p "${DST}"
rsync -a --delete \
  --exclude='.git/' \
  --exclude='.state/' \
  --exclude='.gitignore' \
  --exclude='install.bat' \
  --exclude='uninstall.bat' \
  --exclude='install.sh' \
  --exclude='uninstall.sh' \
  "${SRC}/" "${DST}/"

echo "[AGY Cold-Start Intro] Installed successfully (zero-ASAR)."
echo "[TIP] Launch Antigravity with --remote-debugging-port=0 and enable agy-coldstart-intro in Customizations -> Plugins."
