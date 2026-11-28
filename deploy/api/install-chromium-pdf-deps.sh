#!/usr/bin/env bash
# Install Chromium and shared libraries required for Puppeteer PDF generation on Debian/Ubuntu.
# Run on the API server as root: sudo bash deploy/api/install-chromium-pdf-deps.sh
set -euo pipefail

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Run as root: sudo bash $0" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

apt-get update

# Core browser + libraries Puppeteer/Chromium need on headless Linux (fixes libgbm.so.1, etc.)
PACKAGES=(
  chromium-browser
  chromium
  libgbm1
  libnss3
  libatk1.0-0
  libatk-bridge2.0-0
  libdrm2
  libxkbcommon0
  libxcomposite1
  libxdamage1
  libxfixes3
  libxrandr2
  libpangocairo-1.0-0
  libcups2
  libgtk-3-0
  libx11-xcb1
  libxshmfence1
  libasound2
  fonts-liberation
  fonts-noto-color-emoji
)

# True when apt can install the package by that exact name. `apt-cache show` is not enough: it
# also succeeds for virtual packages, and on Ubuntu 24.04 libasound2 is one with two providers,
# so `apt-get install libasound2` stops with "has no installation candidate".
has_candidate() {
  local policy
  policy="$(apt-cache policy "$1" 2>/dev/null || true)"
  [[ "$policy" == *"Candidate: "* && "$policy" != *"Candidate: (none)"* ]]
}

# Ubuntu 24.04 renamed many libraries with a t64 suffix (64-bit time_t); the old names are only
# virtual there. Use the name this release can install, and skip what it does not have at all.
to_install=()
for pkg in "${PACKAGES[@]}"; do
  if has_candidate "$pkg"; then
    to_install+=("$pkg")
  elif has_candidate "${pkg}t64"; then
    to_install+=("${pkg}t64")
  fi
done

if ((${#to_install[@]} == 0)); then
  echo "No known Chromium packages found for this distro." >&2
  exit 1
fi

apt-get install -y --no-install-recommends "${to_install[@]}"

CHROME=""
for candidate in /usr/bin/chromium-browser /usr/bin/chromium /usr/bin/google-chrome-stable; do
  if [[ -x "$candidate" ]]; then
    CHROME="$candidate"
    break
  fi
done

echo ""
echo "Chromium PDF dependencies installed."
if [[ -n "$CHROME" ]]; then
  echo "Recommended API env (add to your .env or systemd unit):"
  echo "  PUPPETEER_EXECUTABLE_PATH=$CHROME"
else
  echo "No system Chromium binary found; Puppeteer bundled Chrome will be used after libs are installed."
fi
echo ""
echo "Restart the API process, then retry PDF download from Purchase Orders."
