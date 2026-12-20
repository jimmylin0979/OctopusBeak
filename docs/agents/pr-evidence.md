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

Use the seeded fixture App, never your own ledger: the screenshots are public.

```sh
npm run desktop:dev:cdp-fixture
```

It seeds a disposable profile in `/tmp/octopusbeak-171-cdp` and starts the App with CDP on `127.0.0.1:9222`. For Preview data, start it with `OCTOPUSBEAK_CDP_PREVIEW_FIXTURE=1 OCTOPUSBEAK_PREVIEW_SOURCE_FIXTURE=1` in front (see [Building on Preview Sources](preview-sources.md)). On Linux without a desktop, prefix it with `dbus-run-session -- xvfb-run --auto-servernum`, as CI does. Navigate to the screen with the `electron-cdp-debugging` skill (`.agents/skills/electron-cdp-debugging/SKILL.md`), then save the window:

```sh
node --input-type=module -e '
import { chromium } from "playwright";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => !p.url().startsWith("devtools:"));
await page.screenshot({ path: process.argv[1] });
await browser.close();
' after.png
```

`browser.close()` only disconnects; stop the App with Ctrl+C in its terminal. Take `before.png` the same way before you change the code, or from a worktree of `origin/main`.

## Attach them

Screenshots live on the `pr-evidence` branch, one folder per PR. That branch never merges, so images never reach `main`. Upload with `gh` after the PR exists:

```sh
PR=123
for shot in before.png after.png; do
  gh api -X PUT "repos/{owner}/{repo}/contents/pr-$PR/$shot" \
    -f message="Evidence for #$PR" -f branch=pr-evidence \
    -f content="$(base64 < "$shot" | tr -d '\n')" --jq .content.download_url
done
```

Each command prints the image URL. Put it in the description:

```md
| Before | After |
| --- | --- |
| ![before](https://raw.githubusercontent.com/jimmylin0979/OctopusBeak/pr-evidence/pr-123/before.png) | ![after](https://raw.githubusercontent.com/jimmylin0979/OctopusBeak/pr-evidence/pr-123/after.png) |
```

To replace a file, add `-f sha=<sha>` with the sha from `gh api "repos/{owner}/{repo}/contents/pr-$PR/$shot?ref=pr-evidence" --jq .sha`. Then edit the description with `gh pr edit <number> --body-file <file>`.

## Fixtures are not live acceptance

Tests and screenshots from fixtures prove the code against those fixtures, not that a bank's current site still matches them. Do not write a live bank acceptance criterion as verified unless you ran it live. See [Test evidence and live service acceptance](workflow-development.md#test-evidence-and-live-service-acceptance).

## Review

The reviewer checks that the evidence matches the diff and the issue's criteria: every criterion is covered, the commands test the changed code, and the screenshots show the changed screen. When evidence is missing or does not match, the reviewer requests changes.
