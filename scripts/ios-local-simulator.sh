#!/usr/bin/env bash
set -euo pipefail

device="${1:?Pass a booted iPhone simulator UDID from xcrun simctl list devices booted.}"
if [ "$#" -ne 1 ]; then
  printf 'Usage: bash scripts/ios-local-simulator.sh SIMULATOR_UDID\n' >&2
  exit 1
fi
repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"
workspace="$repo/data/adpilot-ios.full-live"
origin=http://127.0.0.1:3149
bundle=com.adpilot.ios

for dependency in node xcodebuild xcrun curl lsof; do
  command -v "$dependency" >/dev/null || { printf 'Install %s first.\n' "$dependency" >&2; exit 1; }
done
node -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)' || {
  printf 'AD Pilot requires Node.js 22 or later.\n' >&2
  exit 1
}
if ! xcrun simctl list devices booted -j | node -e '
  const devices = Object.values(JSON.parse(require("node:fs").readFileSync(0)).devices).flat()
  if (!devices.some(device => device.udid === process.argv[1] && device.state === "Booted")) process.exit(1)
' "$device"; then
  printf 'Open the requested simulator before launching AD Pilot.\n' >&2
  exit 1
fi
if [ ! -f "$workspace/db/ios-fixture.json" ] || [ ! -d "$workspace/db/base" ] ||
   [ ! -s "$workspace/full-live-budget.sqlite" ] ||
   [ -L "$workspace" ] || [ -L "$workspace/db" ] || [ -L "$workspace/full-live-budget.sqlite" ]; then
  printf 'The existing Full Live database or spending ledger is missing at %s. Restore it before launching.\n' "$workspace" >&2
  exit 1
fi

source_revision="$(node scripts/ios-local-source-revision.mjs)"

status() {
  curl -fsS --max-time 5 "$origin/api/local-test-mode" | node -e '
    try {
      const { mode, budget, runtime } = JSON.parse(require("node:fs").readFileSync(0))
      if (mode !== "full-live" || budget?.limitUsd !== 1 || !Number.isFinite(budget.remainingUsd) ||
          runtime?.assistantProtocol !== 1 || !runtime.configured || runtime.sourceRevision !== process.argv[1] ||
          runtime.marketingModel !== "gpt-6-luna" || runtime.imageModel !== "gpt-image-2.6-sunburst") process.exit(1)
      process.stdout.write(budget.remainingUsd.toFixed(6))
    } catch { process.exit(1) }
  ' "$source_revision"
}

port_pid() { lsof -nP -tiTCP:3149 -sTCP:LISTEN; }

validate_listener() {
  local pid working_dir
  pid="$(port_pid)" || return 1
  working_dir="$(lsof -a -p "$pid" -d cwd -Fn | sed -n 's/^n//p')" || return 1
  [ "$working_dir" = "$workspace/app" ]
}

if port_pid >/dev/null; then
  if ! validate_listener || ! remaining="$(status 2>/dev/null)"; then
    printf 'The server on port 3149 is outdated or its Full Live runtime could not be verified. Stop it in its terminal, then rerun this command. The workspace and ledger will be reused.\n' >&2
    exit 1
  fi
else
  if [ ! -f node_modules/next/dist/bin/next ]; then
    printf 'Install this checkout’s npm dependencies before launching AD Pilot.\n' >&2
    exit 1
  fi
  if [ -z "${OPENAI_API_KEY:-}" ]; then
    OPENAI_API_KEY="$(security find-generic-password -a "$(id -un)" -s 'AD Pilot Local OpenAI' -w 2>/dev/null || true)"
  fi
  if [ -z "${OPENAI_API_KEY//[[:space:]]/}" ]; then
    printf 'Set OPENAI_API_KEY in this shell or save it in the macOS Keychain as “AD Pilot Local OpenAI” for your Mac account.\n' >&2
    exit 1
  fi
  umask 077
  backend_log="$(mktemp "$workspace/backend.XXXXXX")"
  OPENAI_API_KEY="$OPENAI_API_KEY" nohup bash scripts/ios-local-backend.sh --full-live --authorize-usd 1.00 >"$backend_log" 2>&1 </dev/null &
  backend_pid=$!
  remaining=""
  for ((attempt = 0; attempt < 60; attempt++)); do
    kill -0 "$backend_pid" 2>/dev/null || break
    if validate_listener && remaining="$(status 2>/dev/null)"; then break; fi
    sleep 1
  done
  if [ -z "$remaining" ]; then
    kill -TERM "$backend_pid" 2>/dev/null || true
    printf 'The Full Live backend did not become ready. Backend log is at %s.\n' "$backend_log" >&2
    exit 1
  fi
  printf 'Full Live backend started. Server log is at %s.\n' "$backend_log"
fi
unset OPENAI_API_KEY
printf 'Full Live verified. Remaining authorized budget is $%s of $1.00.\n' "$remaining"

build_dir="$(mktemp -d "${TMPDIR:-/tmp}/adpilot-ios-build.XXXXXX")"
if ! xcodebuild -project ios/AdPilot.xcodeproj -scheme AdPilot -configuration Debug \
  -sdk iphonesimulator -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$build_dir" \
  CODE_SIGNING_ALLOWED=NO build > "$build_dir/build.log" 2>&1; then
  tail -50 "$build_dir/build.log"
  exit 1
fi
app="$build_dir/Build/Products/Debug-iphonesimulator/AdPilot.app"
if [ "$(plutil -extract CFBundleIdentifier raw -o - "$app/Info.plist")" != "$bundle" ] ||
   [ "$(plutil -extract CFBundleDisplayName raw -o - "$app/Info.plist")" != "AD Pilot" ]; then
  printf 'The build does not match the canonical AD Pilot identity.\n' >&2
  exit 1
fi
xcrun simctl install "$device" "$app"
xcrun simctl launch --terminate-running-process "$device" "$bundle"
printf 'AD Pilot updated in place. Build log is at %s.\n' "$build_dir/build.log"
