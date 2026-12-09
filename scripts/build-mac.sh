#!/usr/bin/env bash
# MYP Student Hub — build, verify and (optionally) install on this Mac. Free: no Apple Developer account needed.
#
#   ./scripts/build-mac.sh                    build + test + package only (nothing installed, your data untouched)
#   ./scripts/build-mac.sh --install          …then back up your data, test the new app on a COPY of it, and install
#   ./scripts/build-mac.sh --install --open   …and open the installed app and check it upgraded your data
#   extra options:  --both  (also build for the other chip)   --yes  (don't ask before replacing the installed app)
#
# Safety rules this script follows:
#   • Your data folder is never modified by this script. The new app only touches it after you open it.
#   • Before installing, it makes a full backup (ditto) and verifies every file by SHA-256 + SQLite integrity check.
#   • The packaged app runs its self-test on a separate COPY of your data; installation stops if anything is lost.
#   • The old app is moved into the backup folder (not deleted), so you can always go back.
# Compatible with the bash 3.2 that ships with macOS.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)

INSTALL=0; OPEN=0; BOTH=0; YES=0
for a in "$@"; do
  case "$a" in
    --install) INSTALL=1 ;;
    --open) OPEN=1 ;;
    --both) BOTH=1 ;;
    --yes) YES=1 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown option: $a (see --help)"; exit 2 ;;
  esac
done
if (( OPEN && !INSTALL )); then echo "--open is only used together with --install"; exit 2; fi

say() { printf "\n\033[1m%s\033[0m\n" "$1"; }
ok() { printf "  \033[32m✓\033[0m %s\n" "$1"; }
fail() { printf "\n\033[31m✗ %s\033[0m\n" "$1"; [[ -n "${2:-}" ]] && printf "%s\n" "$2"; exit 1; }

APP_NAME="MYP Student Hub"
DATA_DIR="$HOME/Library/Application Support/$APP_NAME"
DB_NAME="myp-student-hub.sqlite"
INSTALLED="/Applications/$APP_NAME.app"
VERSION=$(node -p "require('./package.json').version")
STAMP=$(date +%Y-%m-%d_%H%M%S)
BACKUP_ROOT="$HOME/Documents/$APP_NAME Backups"
BK="$BACKUP_ROOT/before-$VERSION-$STAMP"
ARCH=$( [[ $(uname -m) == arm64 ]] && echo arm64 || echo x64 )

# Runs a command with a time limit (macOS has no `timeout`). Usage: with_timeout SECONDS cmd args…
with_timeout() {
  local secs=$1; shift
  "$@" & local pid=$!
  local i=0
  while kill -0 "$pid" 2>/dev/null; do
    if (( i >= secs * 2 )); then kill "$pid" 2>/dev/null; sleep 1; kill -9 "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; return 124; fi
    sleep 0.5; i=$((i + 1))
  done
  wait "$pid"
}

# SHA-256 of every file in a folder, as "hash  relative/path" lines (sorted).
tree_hashes() { (cd "$1" && find . -type f ! -name '.DS_Store' -print0 | sort -z | xargs -0 shasum -a 256); }

./scripts/check-mac.sh

say "MYP Student Hub $VERSION — build ($ARCH$( ((BOTH)) && echo ' + other chip'))"
say "1/5 Installing dependencies (npm ci)…"
npm ci --no-audit --no-fund
say "2/5 Running automated tests (must all pass)…"
npm test
say "3/5 Building…"
npm run build
say "4/5 Packaging…"
if (( BOTH )); then npx electron-builder --mac dmg zip --arm64 --x64; else npx electron-builder --mac dmg zip --$ARCH; fi
if [[ $ARCH == arm64 ]]; then APP="$ROOT/release/mac-arm64/$APP_NAME.app"; else APP="$ROOT/release/mac/$APP_NAME.app"; fi
[[ -d "$APP" ]] || fail "Packaged app not found at $APP"
codesign --verify --deep "$APP" 2>/dev/null && ok "ad-hoc code signature valid" || fail "Code signature check failed for $APP"
for f in "Contents/Resources/app.asar"; do [[ -e "$APP/$f" ]] || fail "Packaged app is missing $f"; done
ok "packaged: $APP"

say "5/5 Self-test of the packaged app (on an empty test profile)…"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/myp-selftest.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/empty"
MYP_DATA_DIR="$TMP/empty" with_timeout 120 "$APP/Contents/MacOS/$APP_NAME" --self-test "--self-test-out=$TMP/empty.json" >/dev/null 2>&1 || true
node -e "const r=require('$TMP/empty.json'); if(!r.ok){console.error(JSON.stringify(r,null,1));process.exit(1)}" 2>/dev/null \
  || fail "The packaged app's self-test failed on a fresh profile." "$(cat "$TMP/empty.json" 2>/dev/null || echo 'no report written')"
ok "packaged app starts, opens a database and renders Today"

if (( !INSTALL )); then
  echo
  echo "Built and verified. Nothing was installed and your data was not touched."
  echo "Installers in ./release:"; ls -1 release | grep -E '\.(dmg|zip)$' || true
  echo "To back up your data and install safely:  ./scripts/build-mac.sh --install --open"
  exit 0
fi

# ------------------------------------------------------------------ install path
say "Preparing to install $VERSION"
OLD_VERSION="(not installed)"
if [[ -d "$INSTALLED" ]]; then
  OLD_VERSION=$(defaults read "$INSTALLED/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo unknown)
fi
ok "installed version: $OLD_VERSION"

# The installed app must not be running (it writes the database, and keeps running in the menu bar).
if pgrep -xq "$APP_NAME"; then
  echo "  $APP_NAME is running. Asking it to quit (it saves its data first)…"
  osascript -e "tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 || true
  for _ in $(seq 1 60); do pgrep -xq "$APP_NAME" || break; sleep 0.5; done
  pgrep -xq "$APP_NAME" && fail "$APP_NAME is still running." "Quit it from the menu bar icon (Quit) or with ⌘Q, then run this again."
  ok "app quit"
fi

# --- verified backup of the whole data folder ---
mkdir -p "$BK"
if [[ -d "$DATA_DIR" ]]; then
  say "Backing up your data → $BK"
  ditto "$DATA_DIR" "$BK/data"
  tree_hashes "$DATA_DIR" > "$TMP/src.sha"
  tree_hashes "$BK/data" > "$TMP/copy.sha"
  cmp -s "$TMP/src.sha" "$TMP/copy.sha" || fail "Backup verification failed: the copy differs from the original." "Nothing was installed. Backup folder: $BK"
  cp "$TMP/src.sha" "$BK/SHA256SUMS.txt"
  ok "$(wc -l < "$TMP/src.sha" | tr -d ' ') files copied and verified byte-for-byte (SHA-256)"
  if [[ -f "$BK/data/$DB_NAME" ]]; then
    node scripts/verify-data.mjs inspect "$BK/data/$DB_NAME" > "$BK/database-check.json" \
      || fail "The backed-up database failed its SQLite integrity check." "Nothing was installed. Details: $BK/database-check.json"
    ok "database integrity_check: ok (schema $(node -p "require('$BK/database-check.json').schemaVersion"))"
  else
    echo "  (no database file yet — first install)"
  fi
  DB_HASH_BEFORE=$(shasum -a 256 "$DATA_DIR/$DB_NAME" 2>/dev/null | awk '{print $1}')
else
  echo "  No existing data folder — nothing to back up (fresh install)."
  DB_HASH_BEFORE=""
fi

# --- the new app runs its self-test on a COPY of your data (migration rehearsal) ---
if [[ -f "$BK/data/$DB_NAME" ]]; then
  say "Rehearsing the upgrade on a copy of your data…"
  ditto "$BK/data" "$TMP/rehearsal"
  MYP_DATA_DIR="$TMP/rehearsal" with_timeout 180 "$APP/Contents/MacOS/$APP_NAME" --self-test "--self-test-out=$TMP/rehearsal.json" >/dev/null 2>&1 || true
  [[ -f "$TMP/rehearsal.json" ]] || fail "The new version did not finish its self-test on the copy of your data." "Nothing was installed. Your data is unchanged. Backup: $BK"
  cp "$TMP/rehearsal.json" "$BK/upgrade-rehearsal.json"
  node scripts/verify-data.mjs compare "$BK/data/$DB_NAME" "$TMP/rehearsal.json" > "$BK/upgrade-rehearsal-check.json" \
    || fail "The upgrade rehearsal found a problem — installation stopped." "$(cat "$BK/upgrade-rehearsal-check.json")
Nothing was installed. Your data is unchanged. Backup: $BK"
  ok "upgrade rehearsal passed: every record kept ($(node -p "require('$BK/upgrade-rehearsal-check.json').rowsChecked") rows checked), schema $(node -p "const r=require('$BK/upgrade-rehearsal-check.json');r.schemaBefore+' → '+r.schemaAfter")"
  # The real data must not have been touched by any of this.
  [[ "$(shasum -a 256 "$DATA_DIR/$DB_NAME" | awk '{print $1}')" == "$DB_HASH_BEFORE" ]] || fail "Your database changed during the rehearsal (it should not have)." "Nothing was installed. Backup: $BK"
  ok "your real data was not modified"
fi

# --- rollback instructions, written before anything changes ---
cat > "$BK/HOW-TO-GO-BACK.txt" <<EOF
MYP Student Hub — how to go back to version $OLD_VERSION
Backup made $STAMP before installing $VERSION.

This folder contains:
  data/                      exact copy of ~/Library/Application Support/$APP_NAME (verified, see SHA256SUMS.txt)
  $APP_NAME.app              the previous app (if one was installed)
  database-check.json        integrity check of the backed-up database
  upgrade-rehearsal*.json    result of testing $VERSION on a copy of your data

To go back:
  1. Quit MYP Student Hub (menu bar icon → Quit, or ⌘Q).
  2. In Terminal:
       mv "/Applications/$APP_NAME.app" ~/.Trash/
       ditto "$BK/$APP_NAME.app" "/Applications/$APP_NAME.app"
       mv "$DATA_DIR" "$DATA_DIR (from $VERSION)"
       ditto "$BK/data" "$DATA_DIR"
  3. Open MYP Student Hub.
Version $OLD_VERSION cannot open data saved by $VERSION (it refuses rather than damaging it), which is why step 2
also restores the data copy. Anything you entered after upgrading stays in "$APP_NAME (from $VERSION)".
EOF

say "Ready to install"
echo "  Installed now:   $OLD_VERSION"
echo "  Will install:    $VERSION ($ARCH)"
echo "  Backup folder:   $BK"
if (( !YES )); then
  read -r -p "  Replace the installed app? The old app is moved into the backup folder. [y/N] " ans
  [[ "$ans" == y || "$ans" == Y || "$ans" == yes ]] || { echo "Cancelled. Nothing installed. (Backup kept at $BK)"; exit 0; }
fi

if [[ -d "$INSTALLED" ]]; then
  mv "$INSTALLED" "$BK/$APP_NAME.app" || fail "Could not move the old app aside (permissions?)." "Nothing was installed."
  ok "previous app kept at $BK/$APP_NAME.app"
fi
if ! ditto "$APP" "$INSTALLED"; then
  [[ -d "$BK/$APP_NAME.app" ]] && ditto "$BK/$APP_NAME.app" "$INSTALLED"
  fail "Copying the new app failed; the previous app was put back."
fi
codesign --verify --deep "$INSTALLED" 2>/dev/null || fail "The installed app's signature check failed." "Go back with: $BK/HOW-TO-GO-BACK.txt"
ok "installed $INSTALLED"

if (( OPEN )); then
  say "Opening $APP_NAME and checking the upgrade…"
  open "$INSTALLED"
  NEW_DB_OK=0
  if [[ -n "$DB_HASH_BEFORE" ]]; then
    for _ in $(seq 1 90); do
      sleep 1
      [[ "$(shasum -a 256 "$DATA_DIR/$DB_NAME" 2>/dev/null | awk '{print $1}')" != "$DB_HASH_BEFORE" ]] || continue
      if node scripts/verify-data.mjs inspect "$DATA_DIR/$DB_NAME" > "$TMP/after.json" 2>/dev/null \
         && [[ $(node -p "require('$TMP/after.json').schemaVersion") -ge 6 ]]; then NEW_DB_OK=1; break; fi
    done
    if (( NEW_DB_OK )); then
      ok "your data was upgraded (schema $(node -p "require('$TMP/after.json').schemaVersion")), integrity ok"
      ls "$DATA_DIR/Backups" 2>/dev/null | grep -q '^pre-migration-' && ok "the app also kept its own verified pre-migration backup in $DATA_DIR/Backups"
    else
      echo "  ! Could not confirm the upgrade within 90 s (the app may be waiting on a dialog). Check the app window."
      echo "    If something is wrong, follow: $BK/HOW-TO-GO-BACK.txt"
    fi
  else
    ok "opened (fresh install)"
  fi
fi

echo
echo "Done. MYP Student Hub $VERSION is installed."
echo "Backup and instructions to go back: $BK"
