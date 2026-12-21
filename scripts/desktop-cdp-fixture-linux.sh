#!/usr/bin/env bash
set -euo pipefail

# Start the CDP fixture App on Linux without a desktop session, for PR
# screenshots (docs/agents/pr-evidence.md):
#   bash scripts/desktop-cdp-fixture-linux.sh
#
# The App needs an encrypted Secret Service backend for Electron's safeStorage.
# Without an unlocked keyring, its main process blocks at startup and CDP
# accepts connections but never answers.
# Like scripts/run-linux-ci-tests.sh, unlock a keyring with a random password,
# but in a D-Bus session of its own and with its files in a temporary
# directory, so the person's own session and login keyring are never touched.
if [[ "${OCTOPUSBEAK_CDP_OWN_DBUS:-}" != "1" ]]; then
  OCTOPUSBEAK_CDP_OWN_DBUS=1 exec dbus-run-session -- bash "$0" "$@"
fi

keyring_home="$(mktemp -d -t octopusbeak-cdp-keyring.XXXXXX)"
trap 'rm -rf "$keyring_home"' EXIT
export XDG_CURRENT_DESKTOP=GNOME
export XDG_DATA_HOME="$keyring_home"
openssl rand -hex 32 | tr -d '\n' | gnome-keyring-daemon --unlock --components=secrets >/dev/null

xvfb-run --auto-servernum --server-args="-screen 0 1440x900x24" npm run desktop:dev:cdp-fixture
