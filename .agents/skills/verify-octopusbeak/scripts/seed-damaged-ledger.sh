#!/usr/bin/env bash
# Add a fake damaged-ledger record to the FIXTURE profile of a run (ADR 0150 layout: a sibling folder of the
# ledger named "<ledger>.damaged-<UTC stamp>"). Reset ledger reads the folder list when its dialog opens, so
# this works while the app runs. Usage: bash seed-damaged-ledger.sh <evidence-dir>
set -euo pipefail
ev=${1:?usage: seed-damaged-ledger.sh <evidence-dir>}
data=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["dataDir"])' "$ev/run.json")
case "$data" in /tmp/octopusbeak-verify-*) ;; *) echo "refusing: $data is not a verify data folder" >&2; exit 2;; esac
dir="$data/data/pglite.damaged-2026-01-01T00-00-00Z"
[ -d "$data/data/pglite" ] || { echo "no ledger folder at $data/data/pglite; is this the fixture?" >&2; exit 2; }
mkdir -p "$dir"
head -c 1048576 /dev/zero > "$dir/fake-damaged-table.bin"   # 1 MB of nothing; only the folder and size matter
echo "seeded $dir"
