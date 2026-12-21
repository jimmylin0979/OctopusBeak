#!/usr/bin/env node
// Checks that a pull request body carries the evidence that
// .github/pull_request_template.md asks for. See docs/agents/pr-evidence.md.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const SECTIONS = Object.freeze(["Issue", "Acceptance criteria", "Test evidence", "Screenshots"]);

/** A file whose change can alter what the person sees in the App or on the site. */
export function isUiPath(path) {
  if (path.startsWith("docs/")) return false;
  if (/\.check\.[cm]?[jt]s$/u.test(path) || /\.test\.[cm]?[jt]s$/u.test(path)) return false;
  if (/\.(?:svelte|css)$/u.test(path)) return true;
  if (path === "src/app.html") return true;
  if (path.startsWith("static/") || path.startsWith("site/")) return true;
  if (path.startsWith("src/lib/i18n/")) return true;
  return path.startsWith("src/") && /(?:^|\/|-)copy\.ts$/u.test(path);
}

/** A file that only documents: Markdown anywhere, or anything under docs/. */
export function isDocsPath(path) {
  return path.endsWith(".md") || path.startsWith("docs/");
}

function stripComments(text) {
  return text.replace(/<!--[\s\S]*?(?:-->|$)/gu, "");
}

/** Splits the body into `## ` sections, keyed by lower-case heading. */
export function parseSections(body) {
  const sections = new Map();
  let current = null;
  for (const line of stripComments(body).replace(/\r\n?/gu, "\n").split("\n")) {
    const heading = /^##\s+(.+?)\s*#*\s*$/u.exec(line);
    if (heading) {
      current = heading[1].toLowerCase();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (current !== null) sections.get(current).push(line);
  }
  return new Map([...sections].map(([name, lines]) => [name, lines.join("\n").trim()]));
}

const CHECKED = /^\s*[-*]\s+\[[xX]\]/gmu;
const UNCHECKED = /^\s*[-*]\s+\[ \]/gmu;
const IMAGE = /!\[[^\]]*\]\([^)\s]+[^)]*\)|<img\s[^>]*src=/iu;
const NOT_APPLICABLE = /^\s*N\/A\s*[:\-–—]\s*\S/imu;

/**
 * Returns one message per missing piece of evidence; an empty list passes.
 * `changedFiles` are repository paths the pull request changes.
 */
export function checkPrEvidence({ body, changedFiles }) {
  const sections = parseSections(body ?? "");
  const problems = [];
  const missing = SECTIONS.filter((name) => !sections.has(name.toLowerCase()));
  for (const name of missing) problems.push(`Missing section "## ${name}".`);

  const docsOnly = changedFiles.length > 0 && changedFiles.every(isDocsPath);
  const uiFiles = docsOnly ? [] : changedFiles.filter(isUiPath);

  const issue = sections.get("issue");
  if (issue !== undefined && !/#\d+|\/issues\/\d+/u.test(issue)) {
    problems.push(`"## Issue" names no issue. Write "Closes #<number>".`);
  }

  const criteria = sections.get("acceptance criteria");
  if (criteria !== undefined) {
    const unchecked = criteria.match(UNCHECKED)?.length ?? 0;
    if ((criteria.match(CHECKED)?.length ?? 0) === 0) {
      problems.push(`"## Acceptance criteria" has no checked box. List each criterion from the issue as "- [x] <criterion>: <how it was verified>".`);
    }
    if (unchecked > 0) {
      problems.push(`"## Acceptance criteria" still has ${unchecked} unchecked box${unchecked === 1 ? "" : "es"}. Verify each criterion, or ask the PM to change the issue.`);
    }
  }

  const evidence = sections.get("test evidence");
  if (!docsOnly && evidence !== undefined && evidence === "") {
    problems.push(`"## Test evidence" is empty. Paste the exact commands you ran and their result summary.`);
  }

  const screenshots = sections.get("screenshots");
  if (uiFiles.length > 0 && screenshots !== undefined && !IMAGE.test(screenshots) && !NOT_APPLICABLE.test(screenshots)) {
    const listed = uiFiles.slice(0, 5).join(", ") + (uiFiles.length > 5 ? `, and ${uiFiles.length - 5} more` : "");
    problems.push(`"## Screenshots" has no image, but this PR changes UI files (${listed}). Add before/after CDP screenshots, or write "N/A: <reason>".`);
  }
  return problems;
}

function main() {
  const [changedFilesPath] = process.argv.slice(2);
  if (!changedFilesPath) {
    console.error("Usage: PR_BODY=<body> check-pr-evidence <file listing changed paths, one per line>");
    process.exit(2);
  }
  const changedFiles = readFileSync(changedFilesPath, "utf8").split("\n").map((line) => line.trim()).filter(Boolean);
  const problems = checkPrEvidence({ body: process.env.PR_BODY ?? "", changedFiles });
  if (problems.length === 0) {
    console.log("PR evidence is complete.");
    return;
  }
  console.error("The PR description is missing evidence (see docs/agents/pr-evidence.md):");
  for (const problem of problems) console.error(`- ${problem}`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
