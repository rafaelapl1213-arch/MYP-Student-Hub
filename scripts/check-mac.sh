#!/usr/bin/env bash
# Checks this Mac for everything needed to build MYP Student Hub. Installs nothing.
set -uo pipefail
ok() { printf "  \033[32m✓\033[0m %s\n" "$1"; }
bad() { printf "  \033[31m✗\033[0m %s\n" "$1"; MISSING=1; }
warn() { printf "  \033[33m!\033[0m %s\n" "$1"; }
MISSING=0
echo "MYP Student Hub — build environment check"

if [[ "$(uname -s)" != "Darwin" ]]; then
  bad "This script is for macOS (found $(uname -s)). You can still run tests and 'npm run dist:linux-dir' elsewhere."
  exit 1
fi
ok "macOS $(sw_vers -productVersion) ($(uname -m) — $([[ $(uname -m) == arm64 ]] && echo 'Apple Silicon' || echo 'Intel'))"
MAJOR=$(sw_vers -productVersion | cut -d. -f1)
if (( MAJOR < 12 )); then bad "macOS 12 Monterey or newer is required to run the app (Electron 44)."; fi

if command -v node >/dev/null 2>&1; then
  NV=$(node -p 'process.versions.node'); NMAJ=${NV%%.*}
  if (( NMAJ >= 20 )); then ok "Node.js $NV"; else bad "Node.js $NV is too old (need 20+). Install: brew install node@22   or the LTS installer from https://nodejs.org"; fi
else
  bad "Node.js not found. Install the free LTS installer from https://nodejs.org  — or with Homebrew: brew install node@22"
fi
command -v npm >/dev/null 2>&1 && ok "npm $(npm -v)" || bad "npm not found (it comes with Node.js)."
command -v git >/dev/null 2>&1 && ok "git $(git --version | awk '{print $3}')" || warn "git not found (optional). Install: xcode-select --install"
command -v codesign >/dev/null 2>&1 && ok "codesign available (free ad-hoc signing)" || bad "codesign missing. Install Apple's free Command Line Tools: xcode-select --install"
command -v hdiutil >/dev/null 2>&1 && ok "hdiutil available (DMG creation)" || bad "hdiutil missing (it is part of macOS)."
FREE_GB=$(df -g . | awk 'NR==2 {print $4}')
if (( FREE_GB >= 4 )); then ok "${FREE_GB} GB free disk space"; else bad "Only ${FREE_GB} GB free — about 4 GB is needed for dependencies and builds."; fi
if ! command -v brew >/dev/null 2>&1; then warn "Homebrew not installed (optional). To install: /bin/bash -c \"\$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\""; fi

if (( MISSING )); then echo; echo "Fix the items marked ✗ and run this again."; exit 1; fi
echo; echo "All set. Next: ./scripts/build-mac.sh"
