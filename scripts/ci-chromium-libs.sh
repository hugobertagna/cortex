#!/usr/bin/env bash
# The system packages Chromium needs on the Linux machines of test.yml: what `npx playwright install-deps chromium` does,
# without its worst case. On some machines the Ubuntu mirror of GitHub gives 20 kB/s (24 December 2026: 20 minutes for
# 22 MB of fonts), and apt changes mirror when one fails, never when it is only slow. So each try to download has a limit,
# and the second one asks another mirror; what is already there is kept. Only a download can be cut, never an
# installation. The last word stays Playwright's own command, without a limit: nothing is ever skipped.
set -u
first=${CORTEX_APT_FIRST:-45}
second=${CORTEX_APT_SECOND:-150}
mirrors=${CORTEX_APT_MIRRORS:-/etc/apt/apt-mirrors.txt}

said=$(npx playwright install-deps --dry-run chromium 2>&1)
if grep -q 'All system dependencies are installed' <<<"$said"; then echo 'Rien à installer.'; exit 0; fi
# "Missing system dependencies (12):" then one name per line, indented
mapfile -t packages < <(sed -n 's/^  \([a-z0-9][a-z0-9.+-]*\)$/\1/p' <<<"$said")

download() { # seconds
  sudo timeout -k 5 "$1" sh -c 'apt-get update && apt-get install -y --no-install-recommends --download-only "$@"' apt "${packages[@]}"
}

if [ "${#packages[@]}" -gt 0 ]; then
  ready=1
  if ! download "$first"; then
    echo "Miroir en panne ou trop lent (plus de $first s) : second essai sur les autres."
    if [ -f "$mirrors" ]; then sudo sed -i '/azure/d' "$mirrors"; fi
    download "$second" || ready=0
  fi
  if [ "$ready" = 1 ] && sudo apt-get install -y --no-install-recommends --no-download "${packages[@]}"; then exit 0; fi
fi
echo 'Installation par Playwright, sans limite de temps.'
exec npx playwright install-deps chromium
