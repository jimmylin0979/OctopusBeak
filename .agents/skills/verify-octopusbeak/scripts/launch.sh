#!/usr/bin/env bash
# Start the OctopusBeak desktop app on fixture data with its own data folder and CDP port. Linux only.
# Usage, from the worktree root: bash <skill>/scripts/launch.sh [label]
# Runs in the foreground until the app stops: use a second terminal or a background job for the rest.
#   VERIFY_EVIDENCE_DIR  evidence folder (default: $XDG_STATE_HOME/octopusbeak-verify/<worktree>-<label>)
#   VERIFY_HEADLESS=1    run on a private Xvfb display (needs xvfb-run)
set -euo pipefail
die() { echo "launch: $1" >&2; exit "${2:-2}"; }
[ "$(uname -s)" = Linux ] || die "Linux only (the helpers use /proc and ss)"
for tool in ps ss pgrep python3 git npm; do command -v "$tool" >/dev/null || die "missing command: $tool"; done
label=${1:-default}
[[ $# -le 1 && $label =~ ^[A-Za-z0-9._-]+$ ]] || die "usage: launch.sh [label]  (label: letters, digits, . _ -)"
repo=$(pwd -P)
[ -f "$repo/package.json" ] && grep -q '"desktop:dev:cdp-fixture"' "$repo/package.json" || die "not an OctopusBeak worktree root: $repo"
[ -d "$repo/node_modules/playwright" ] || die "run npm ci first: node_modules/playwright missing"
wt=$(basename "$repo")
[[ $wt =~ ^[A-Za-z0-9._-]+$ ]] || die "worktree folder name has unsupported characters: $wt"
data=/tmp/octopusbeak-verify-$wt
ev=$(realpath -m -- "${VERIFY_EVIDENCE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/octopusbeak-verify/$wt-$label}")
case "$ev" in /tmp/octopusbeak-verify-*) die "evidence folder must not match /tmp/octopusbeak-verify-* (cleanup deletes it): $ev";; esac

# Refuse to share a data folder or an evidence folder with a live run.
pgrep -f -- "--user-data-dir=$data( |$)" >/dev/null && die "an app already uses $data; stop that run with cleanup.sh" 3
if [ -f "$ev/run.json" ]; then
  old=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["launchPid"])' "$ev/run.json")
  [ "$(readlink "/proc/$old/cwd" 2>/dev/null)" = "$repo" ] && die "a run using $ev is still alive (pid $old); stop it with cleanup.sh" 3
fi
mkdir -p "$ev"
# Drop only what these scripts write, so a reused folder cannot show stale results.
rm -rf -- "$ev"/{run.json,doctor.json,app.log,cleanup.txt,automation-run-history,settings-reset-ledger-damaged,assets-accounts}

headless=0; [ "${VERIFY_HEADLESS:-}" = 1 ] && headless=1
tdcc=${OCTOPUSBEAK_CDP_TDCC_OUTCOME:-}
[[ $tdcc =~ ^[a-z-]*$ ]] || die "unexpected OCTOPUSBEAK_CDP_TDCC_OUTCOME"
port=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
python3 - "$ev/run.json" "$label" "$repo" "$data" "$port" "$$" "$headless" "$tdcc" \
  "$(git -C "$repo" rev-parse --short HEAD)" "$(git -C "$repo" branch --show-current)" <<'PY'
import json, sys, datetime
out, label, repo, data, port, pid, headless, tdcc, head, branch = sys.argv[1:]
json.dump(dict(label=label, repo=repo, dataDir=data, port=int(port), launchPid=int(pid), headless=headless == "1",
               tdccOutcome=tdcc, head=head, branch=branch,
               startedAt=datetime.datetime.now(datetime.timezone.utc).isoformat()), open(out, "w"), indent=2)
PY
echo "evidence: $ev"
echo "port: $port  data: $data  app log: $ev/app.log"

export OCTOPUSBEAK_CDP_FIXTURE_USER_DATA=$data OCTOPUSBEAK_CDP_PORT=$port
# The app follows the system language; the journeys assert English text.
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 LANGUAGE=en_US
run=(npm run desktop:dev:cdp-fixture -- --lang=en-US)
if [ $headless = 1 ]; then
  command -v xvfb-run >/dev/null || die "VERIFY_HEADLESS=1 needs xvfb-run"
  # Without these Electron would open on the Wayland session instead of Xvfb.
  unset WAYLAND_DISPLAY
  export XDG_SESSION_TYPE=x11
  run=(xvfb-run -a -s "-screen 0 1440x1000x24" "${run[@]}" --ozone-platform=x11)
fi
exec "${run[@]}" > "$ev/app.log" 2>&1
