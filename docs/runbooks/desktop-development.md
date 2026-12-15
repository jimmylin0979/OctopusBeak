# Desktop development lifecycle

Status: Current

From the repository root, run `npm run desktop:dev -- <Electron flags>`. This
builds the renderer and main process, then starts Electron under
`scripts/desktop-dev.mjs`. Arguments such as the recording background-rendering
flags are forwarded unchanged.

Stop the development app with **Ctrl+C in its launch terminal**, or quit the app
normally. The supervisor owns a separate process group for each launch. When
the main process exits, crashes, or the terminal sends SIGINT, SIGTERM, or SIGHUP,
it sends SIGTERM to that group, waits up to three seconds, and sends SIGKILL to
any remaining group members. It does not match process names or touch another
desktop instance.

The supervisor also checks the project directory, Electron runtime directory,
and main entrypoint once per second. Missing paths, filesystem queries that take
longer than 1.5 seconds, and changed device/inode identities stop that launch and
return exit code 1. Its code uses only Node built-ins after startup, so it can
still clean the Electron group if an external project volume disappears while
the host Node runtime remains available. Use a Node installation on the internal
disk when the project is on an external volume.

**Quit the app before ejecting or disconnecting its project disk.** The guard
limits leftover processes; it cannot preserve an app or database whose backing
volume is forcibly removed. Running the development checkout and dependencies
on the internal disk avoids that dependency. Killing the supervisor itself with
SIGKILL bypasses its cleanup; use the handled signals above. This guard covers
`desktop:dev`, including the CDP fixture and the documented recording commands;
direct `electron .` invocations and packaged releases do not use it.

The recording scripts attach to an existing app over CDP. Their
`browser.close()` disconnects Playwright; it does not quit the existing app.
After every recording, return to the launch terminal and press Ctrl+C before
re-seeding the demo profile or removing its disk.

Verify the lifecycle protection without opening an app or using a real ledger:

```bash
node --test scripts/desktop-process-supervisor.check.mjs
```

The checks use real isolated Node process groups, including workers that ignore
SIGTERM, and cover main-process exit/crash, interruption, missing/replaced
backing paths, failed launch, and interruption before launch. macOS and Linux
process groups are required for this development launcher.

## Running several worktrees at once

The App takes a single-instance lock on its user data folder, because the
ledger and `credentials.json` have no cross-process lock of their own (ADR
0147). Every checkout that shares a user data folder therefore shares one App:
a second launch hands over to the first and quits.

`desktop:dev` gives each linked git worktree its own folder instead. The main
checkout is unchanged: it still uses the default user data folder and CDP port
9222. In a linked worktree, `scripts/worktree-dev-env.mjs` supplies:

| Variable | Worktree value |
| --- | --- |
| `OCTOPUSBEAK_USER_DATA` | `~/.config/OctopusBeak-dev/<worktree folder name>` |
| `OCTOPUSBEAK_CDP_PORT` | The first free port from 9223, chosen at each launch |
| `OCTOPUSBEAK_WORKFLOW_DIAGNOSTICS_FILE` | `$TMPDIR/octopusbeak-workflow-failures-<worktree folder name>.jsonl` |

Each launch claims its CDP port by holding `127.0.0.1:<port + 10000>` (19223
for 9223, and so on) until it exits, so worktrees started at the same moment
never pick the same port, and a crashed launch frees its claim with it. A port
any other program already listens on is skipped too.

The launch prints the worktree, user data folder and CDP port it chose. A
variable set in the shell always wins, then the worktree's ignored
`.octopusbeak-dev.env`, then the values above. The env file is optional; a
worktree made without it gets the same values. To write it when a worktree is
created, use this as the workspace setup hook (for Orca, Settings → Repository
hooks):

```bash
npm install && node scripts/worktree-dev-env.mjs setup
```

A worktree's user data folder starts empty, so it opens with the First-run
Welcome. Seed demo data into it while its App is closed:

```bash
node --no-warnings --experimental-strip-types scripts/seed-app-demo.ts ~/.config/OctopusBeak-dev/<worktree folder name>
```

`scripts/seed-spending-demo.ts` takes the same argument. Do not copy your own ledger: a feature
branch may migrate its schema, and a copy taken while the App is open can be
torn. Removing a worktree does not delete its user data folder;
`node scripts/worktree-dev-env.mjs archive` prints where it is, and deleting it
stays a manual step.

## Usage statistics in development

A development build never sends usage statistics (ADR 0078); only packaged apps do. With
`OCTOPUSBEAK_USAGE_PING_URL=https://<worker host>/v1/ping` set before `npm run desktop:dev`, the
build carries the endpoint and asks the one-time question; without it, the app does not ask.

To see the one-time usage statistics dialog again, start with
`OCTOPUSBEAK_ASK_USAGE_STATISTICS=1 npm run desktop:dev`. The dialog then appears on every launch
until it is answered, even after an earlier answer and without the endpoint. Answering it still
writes the switch to `settings.json`. Packaged apps ignore this variable.


## App updates in development

A development build never checks GitHub for updates (ADR 0083). To drive the update flow, serve a
stand-in feed on `127.0.0.1` and point the build at it:

```bash
npm run desktop:dev:update-feed-fixture
```

```bash
OCTOPUSBEAK_UPDATE_FEED_FIXTURE=http://127.0.0.1:4555/latest/feed.json OCTOPUSBEAK_USER_DATA=/tmp/octopusbeak-update-dev npm run desktop:dev
```

The fixture offers the next minor version with a 60 MB ZIP of random bytes, served at 2 MB/s
through the same redirect GitHub uses. A new user data folder opens with the First-run Welcome
once; select **Skip intro**, then **Maybe later**, and the same folder opens straight to the App
from then on. The App checks once the automation runtime is ready, so
**Download update** appears at the bottom of the sidebar; Settings › Automatic updates has
**Check now** and the two switches. Turning on **Download updates automatically** while an update is
offered starts the download at once.

Change the fixture with options after `--`, for example
`npm run desktop:dev:update-feed-fixture -- --mode bad-sha --rate-mb 10`:

| Option | Effect |
| --- | --- |
| `--mode update` | A newer version (default). |
| `--mode current` | The running version; Settings shows the App is up to date. |
| `--mode bad-sha` | The checksum does not match; the sidebar offers **Retry download**. |
| `--mode broken-download` | The connection drops halfway; the sidebar offers **Retry download**. |
| `--mode feed-error` | The feed answers 503; Settings says the check failed. |
| `--size-mb`, `--rate-mb` | ZIP size and download speed. |

The development build stops before Squirrel.Mac: once the ZIP is verified, it reads it back from
the hand-off server itself and reaches **Restart to update**, and restarting only logs
`app-update-fixture-restart-skipped`. The real install needs a signed release. Downloads land in
`<user data>/updates`; `OCTOPUSBEAK_USER_DATA` keeps them and the switches out of your own data.
Packaged apps ignore `OCTOPUSBEAK_UPDATE_FEED_FIXTURE`.
