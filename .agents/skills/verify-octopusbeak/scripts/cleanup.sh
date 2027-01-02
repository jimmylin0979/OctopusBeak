#!/usr/bin/env bash
# Stop ONLY the app this run started (SIGINT to its supervisor, per docs/runbooks/desktop-development.md),
# check nothing is left, delete the scratch data folder. Evidence is never touched. Linux only.
# Usage: bash <skill>/scripts/cleanup.sh <evidence-dir>
set -uo pipefail
[ "$(uname -s)" = Linux ] || { echo "cleanup: Linux only" >&2; exit 2; }
ev=${1:?usage: cleanup.sh <evidence-dir>}
[ -f "$ev/run.json" ] || { echo "cleanup: no run.json in $ev" >&2; exit 2; }
j() { python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get(sys.argv[2],""))' "$ev/run.json" "$1"; }
repo=$(j repo); port=$(j port); launch=$(j launchPid); data=$(j dataDir)
rc=0; out="$ev/cleanup.txt"; : > "$out"; say() { echo "$*" | tee -a "$out"; }
args() { tr '\0' ' ' 2>/dev/null < "/proc/$1/cmdline"; }
ours() { [ "$(readlink "/proc/$1/cwd" 2>/dev/null)" = "$repo" ]; }
tree() { echo "$1"; local c; for c in $(ps -o pid= --ppid "$1"); do tree "$c"; done; }

# Snapshot the launch tree (npm, supervisor, Electron, Xvfb) before stopping anything.
declare -A seen=()
if ours "$launch"; then for p in $(tree "$launch"); do seen[$p]=$(args "$p"); done; fi
sup=
for p in "${!seen[@]}"; do [[ ${seen[$p]} =~ ^node\ [^\ ]*scripts/desktop-dev\.mjs ]] && ours "$p" && sup=$p; done
# The launch process can die first and leave the app orphaned: fall back to the supervisor doctor recorded.
rec=$(j supervisorPid)
if [ -z "$sup" ] && [ -n "$rec" ] && ours "$rec" && [[ $(args "$rec") =~ ^node\ [^\ ]*scripts/desktop-dev\.mjs ]]; then
  sup=$rec; for p in $(tree "$rec"); do seen[$p]=$(args "$p"); done
fi
x=$(j xvfbPid)
[ -n "$x" ] && [ "$(args "$x")" = "$(j xvfbArgs) " ] && seen[$x]=$(args "$x")

if [ -n "$sup" ]; then
  say "SIGINT supervisor $sup"; kill -INT "$sup"
elif [ ${#seen[@]} -gt 0 ]; then
  say "no supervisor yet; SIGTERM to the launch tree of pid $launch"; kill -TERM "${!seen[@]}" 2>/dev/null
else say "launch process already gone"; fi

left() { for p in "${!seen[@]}"; do [ -n "${seen[$p]}" ] && [ "$(args "$p")" = "${seen[$p]}" ] && echo "$p ${seen[$p]}"; done; }
for _ in $(seq 30); do [ -z "$(left)" ] && break; sleep 1; done
# xvfb-run stops its server itself; an orphaned one has to be stopped here.
if [ -n "$x" ] && ! ours "$launch" && [ -n "${seen[$x]:-}" ] && [ "$(args "$x")" = "${seen[$x]}" ]; then
  say "SIGTERM orphaned Xvfb $x"; kill -TERM "$x"; sleep 2
fi
stray=$( { left; pgrep -af -- "--user-data-dir=$data( |$)|remote-debugging-port=$port( |$)"; } | sort -u )
if [ -n "$stray" ]; then say "LEFTOVER processes (report; do not kill by name):"; say "$stray"; rc=1; fi
if ss -ltnH "sport = :$port" | grep -q .; then say "port $port still listening"; rc=1; fi
case "$data" in /tmp/octopusbeak-verify-*) [ $rc -eq 0 ] && rm -rf -- "$data" && say "removed $data";; esac
say "cleanup exit $rc; evidence kept in $ev"
exit $rc
