import assert from "node:assert/strict";
import { test } from "node:test";

import { checkPrEvidence, isDocsPath, isUiPath } from "./check-pr-evidence.mjs";

const complete = `## Issue

Closes #12

## Acceptance criteria

- [x] Shows the balance: checked in the CDP fixture screenshot below.
- [x] Rejects an empty name: \`npm run test -- src/lib/x.check.ts\`.

## Test evidence

\`\`\`text
npm run test -- src/lib/x.check.ts
# pass 4, fail 0
\`\`\`

## Screenshots

![before](https://raw.githubusercontent.com/o/r/pr-evidence/pr-12/before.png)
`;

const code = ["src/lib/x.ts"];
const ui = ["src/lib/overview/components/Tile.svelte", "src/lib/x.ts"];

test("a complete body passes", () => {
  assert.deepEqual(checkPrEvidence({ body: complete, changedFiles: ui }), []);
});

test("each missing section is named", () => {
  const problems = checkPrEvidence({ body: "Closes #12", changedFiles: code });
  assert.deepEqual(problems, [
    'Missing section "## Issue".',
    'Missing section "## Acceptance criteria".',
    'Missing section "## Test evidence".',
    'Missing section "## Screenshots".',
  ]);
});

test("acceptance criteria need a checked box and no unchecked one", () => {
  const none = complete.replace(/- \[x\] .*\n/gu, "- the balance shows\n");
  assert.match(checkPrEvidence({ body: none, changedFiles: code }).join("\n"), /no checked box/u);
  const one = complete.replace("- [x] Rejects", "- [ ] Rejects");
  assert.deepEqual(checkPrEvidence({ body: one, changedFiles: code }), [
    '"## Acceptance criteria" still has 1 unchecked box. Verify each criterion, or ask the PM to change the issue.',
  ]);
});

test("template comments do not count as content", () => {
  const body = complete.replace(/## Test evidence[\s\S]*?## Screenshots/u, "## Test evidence\n\n<!-- Paste the commands. -->\n\n## Screenshots");
  assert.match(checkPrEvidence({ body, changedFiles: code }).join("\n"), /"## Test evidence" is empty/u);
});

test("a UI change needs an image or an N/A reason", () => {
  const body = complete.replace(/!\[before\].*/u, "");
  const problems = checkPrEvidence({ body, changedFiles: ui });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /Tile\.svelte/u);
  assert.deepEqual(checkPrEvidence({ body: complete.replace(/!\[before\].*/u, "N/A: only a class rename"), changedFiles: ui }), []);
  assert.match(checkPrEvidence({ body: complete.replace(/!\[before\].*/u, "N/A"), changedFiles: ui }).join(), /no image/u);
  assert.deepEqual(checkPrEvidence({ body: complete.replace(/!\[before\].*/u, '<img src="https://x/a.png">'), changedFiles: ui }), []);
});

test("a change without UI files needs no screenshot", () => {
  const body = complete.replace(/!\[before\].*/u, "");
  assert.deepEqual(checkPrEvidence({ body, changedFiles: code }), []);
});

test("a docs-only change is exempt from test evidence and screenshots", () => {
  const body = "## Issue\n\nCloses #3\n\n## Acceptance criteria\n\n- [x] Documents X: read it.\n\n## Test evidence\n\n## Screenshots\n";
  assert.deepEqual(checkPrEvidence({ body, changedFiles: ["docs/agents/x.md", "AGENTS.md"] }), []);
  assert.match(checkPrEvidence({ body, changedFiles: ["docs/agents/x.md", "scripts/x.mjs"] }).join(), /Test evidence/u);
  assert.match(checkPrEvidence({ body: "## Issue\n\nCloses #3", changedFiles: ["README.md"] }).join(), /Missing section "## Screenshots"/u);
});

test("the issue section must name an issue", () => {
  assert.match(checkPrEvidence({ body: complete.replace("Closes #12", ""), changedFiles: code }).join(), /"## Issue" names no issue/u);
  assert.match(checkPrEvidence({ body: complete.replace("Closes #12", "Closes #"), changedFiles: code }).join(), /names no issue/u);
  const url = complete.replace("Closes #12", "Closes https://github.com/o/r/issues/12");
  assert.deepEqual(checkPrEvidence({ body: url, changedFiles: code }), []);
});

test("the unedited template fails", async () => {
  const { readFileSync } = await import("node:fs");
  const template = readFileSync(new URL("../.github/pull_request_template.md", import.meta.url), "utf8");
  const problems = checkPrEvidence({ body: template, changedFiles: ui });
  assert.equal(problems.length, 5, problems.join("\n"));
});

test("UI paths", () => {
  for (const path of [
    "src/lib/spending/components/Row.svelte",
    "src/routes/+layout.svelte",
    "src/app.css",
    "src/app.html",
    "src/lib/overview/copy.ts",
    "src/lib/i18n/shared-copy.ts",
    "static/favicon.webp",
    "site/index.html",
  ]) assert.equal(isUiPath(path), true, path);
  for (const path of [
    "src/lib/overview/overview.ts",
    "src/lib/assets/AssetsDashboard.check.ts",
    "src/lib/i18n/i18n.check.ts",
    "docs/specs/001-dynamic-dashboard/x.css",
    "scripts/check-pr-evidence.mjs",
    "electron/main.ts",
  ]) assert.equal(isUiPath(path), false, path);
});

test("docs paths", () => {
  assert.equal(isDocsPath("README.md"), true);
  assert.equal(isDocsPath("docs/assets/x.png"), true);
  assert.equal(isDocsPath("scripts/x.mjs"), false);
});
