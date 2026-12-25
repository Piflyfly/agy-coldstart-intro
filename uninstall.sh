#!/usr/bin/env bash
set -euo pipefail
DST="${HOME}/.gemini/config/plugins/agy-coldstart-intro"
if [ -d "${DST}" ]; then
  rm -rf "${DST}"
  echo "[AGY Cold-Start Intro] Uninstalled cleanly."
else
  echo "[AGY Cold-Start Intro] Plugin directory not found: ${DST}"
fi
