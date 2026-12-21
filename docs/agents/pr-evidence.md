# PR evidence

Every pull request description shows how the change was verified. `.github/pull_request_template.md` has the four sections, and the `PR evidence` check (`.github/workflows/pr-evidence.yml`, which runs `scripts/check-pr-evidence.mjs`) fails the PR when one is missing or incomplete. The check reruns when the description is edited, so fix the description, not the code. Its log names what is missing.

## What goes in each section

- **`## Issue`**: `Closes #<number>`.
- **`## Acceptance criteria`**: each acceptance criterion from the issue as a checked box, with one line on how you verified it, for example `- [x] Shows the loan's paid share: CDP screenshot below, and the liabilities check`. Check a box only after you verified it. The check fails while any box is unchecked. If a criterion cannot be met, ask the PM to change the issue; do not delete it.
- **`## Test evidence`**: the exact commands you ran and their result summary (pass and fail counts). For example:
  - focused checks: `node --no-warnings --experimental-strip-types --test <files>`
  - one lane: `npm run build && node scripts/run-test-lane.mjs electron-cdp` (lanes: `unit`, `browser`, `electron-cdp`, `performance`)
  - everything: `npm test`, and `npm run typecheck`
- **`## Screenshots`**: before and after screenshots from the Electron CDP fixture for any change to what the person sees. Otherwise write `N/A: no UI change`.

The check fails `## Screenshots` when the PR changes a UI file and the section has neither an image nor `N/A: <reason>`. These paths count as UI:

- `*.svelte` and `*.css` files outside `docs/`
- `src/app.html`, `static/`, and `site/`
- user-facing copy: `src/lib/i18n/` and the `copy.ts` files under `src/`

Test files (`*.check.*`, `*.test.*`) never count. A PR that changes only Markdown or files under `docs/` is exempt from `## Test evidence` and `## Screenshots`, but still needs all four headings.

## Take the screenshots

Use the seeded fixture App, never your own ledger: the screenshots are public. Run every command from the repository root with the Node version in `.tool-versions` (25.9.0); an older Node fails with `bad option: --experimental-strip-types`.

On macOS or a Linux desktop:

```sh
npm run desktop:dev:cdp-fixture
```

On Linux without a desktop session, such as an SSH session:

```sh
bash scripts/desktop-cdp-fixture-linux.sh
```

It runs the same command under Xvfb with a throwaway unlocked keyring, as CI does. Without that keyring the App hangs at startup: CDP accepts connections but never answers. It needs `xvfb-run`, `dbus-run-session`, `gnome-keyring-daemon`, and `openssl`.

Either command seeds a disposable profile in `/tmp/octopusbeak-171-cdp`, builds the App, and starts it with CDP on `127.0.0.1:9222`. For Preview data, put `OCTOPUSBEAK_CDP_PREVIEW_FIXTURE=1 OCTOPUSBEAK_PREVIEW_SOURCE_FIXTURE=1` in front (see [Building on Preview Sources](preview-sources.md)). The build takes a minute or two. In a second terminal, wait until CDP answers:

```sh
until curl -sf --noproxy '*' http://127.0.0.1:9222/json/version >/dev/null; do sleep 2; done
```

Navigate to the screen with the `electron-cdp-debugging` skill (`.agents/skills/electron-cdp-debugging/SKILL.md`) and wait until it has finished loading: CDP answers while the first screen still shows grey placeholders. Then save the window, outside the repository:

```sh
mkdir -p /tmp/pr-evidence
node --input-type=module -e '
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => !p.url().startsWith("devtools:"));
const cdp = await page.context().newCDPSession(page);
const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
writeFileSync(process.argv[1], Buffer.from(data, "base64"));
await browser.close();
' /tmp/pr-evidence/after.png
```

This captures the window as shown. Playwright's `page.screenshot` does not when the device pixel ratio is not 1 (it is 0.8 under Xvfb): its image comes out larger, with a blank band on the right and bottom. Open the saved image and check it before you upload it.

`browser.close()` only disconnects; stop the App with Ctrl+C in its terminal. Take `before.png` the same way before you change the code, or from a worktree of `origin/main`.

## Attach them

Screenshots live on the `pr-evidence` branch, one folder per PR. That branch never merges, so images never reach `main`. Upload with `gh` from the repository root after the PR exists. The base64 goes through a file because a screenshot is often too large for one command-line argument:

```sh
PR=123
for shot in before.png after.png; do
  base64 < "/tmp/pr-evidence/$shot" | tr -d '\n' > "/tmp/pr-evidence/$shot.b64"
  gh api -X PUT "repos/{owner}/{repo}/contents/pr-$PR/$shot" \
    -f message="Evidence for #$PR" -f branch=pr-evidence \
    -F content=@"/tmp/pr-evidence/$shot.b64" --jq .content.download_url
done
```

Each command prints the image URL. Put it in the description:

```md
| Before | After |
| --- | --- |
| ![before](https://raw.githubusercontent.com/jimmylin0979/OctopusBeak/pr-evidence/pr-123/before.png) | ![after](https://raw.githubusercontent.com/jimmylin0979/OctopusBeak/pr-evidence/pr-123/after.png) |
```

Then edit the description with `gh pr edit <number> --body-file <file>`. To change a screenshot, upload it under a new name, such as `after-2.png`, and link that. The upload fails for a name that already exists, and `raw.githubusercontent.com` keeps serving a replaced image for up to 5 minutes.

## Fixtures are not live acceptance

Tests and screenshots from fixtures prove the code against those fixtures, not that a bank's current site still matches them. Do not write a live bank acceptance criterion as verified unless you ran it live. See [Test evidence and live service acceptance](workflow-development.md#test-evidence-and-live-service-acceptance).

## Review

The reviewer checks that the evidence matches the diff and the issue's criteria: every criterion is covered, the commands test the changed code, and the screenshots show the changed screen. When evidence is missing or does not match, the reviewer requests changes.
