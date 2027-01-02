#!/usr/bin/env node
// Journey: Assets account list (read-only). Needs an app launched with OCTOPUSBEAK_CDP_TDCC_OUTCOME=exclusions.
// Usage: node journey-assets-accounts.mjs <evidence-dir>
// Each account shows its balance in its own currency; TDCC accounts that a direct source already counts
// are listed apart, behind "Counted through another source". No totals: they depend on exchange rates.
// Long account numbers are compared by their last four digits.
import { openApp, recorder, safeClick, state } from "./lib.mjs";
const ev = process.argv[2]; if (!ev) { console.error("usage: journey-assets-accounts.mjs <evidence-dir>"); process.exit(2); }

// [account name, institution, type, balance]. The two TDCC accounts sharing a Fubon number get a " · 1" or
// " · 2" suffix whose assignment changes between seeds, so names are compared without it.
const counted = [
  ["Cathay United Bank · Bank account · 123456", "Cathay United Bank", "Bank", "TWD 1,000"],
  ["Taipei Fubon Bank · Bank account · 654321", "Taipei Fubon Bank", "Bank", "TWD 3,000"],
  ["Taipei Fubon Bank · Bank account · …5678", "Taipei Fubon Bank via TDCC e-Passbook", "Foreign", "USD 15,200.00"],
  ["Taishin International Bank · Bank account · …5678", "Taishin International Bank via TDCC e-Passbook", "Bank", "TWD 15,200"],
  ["Yuanta Securities · Brokerage account · Account 1", "Yuanta Securities", "Brokerage", "TWD 7,000"],
];
const covered = [
  ["Taipei Fubon Bank · Bank account · …5678", "Taipei Fubon Bank via TDCC e-Passbook", "Bank", "TWD 15,200", "Taipei Fubon Bank"],
  ["Cathay United Bank · Bank account · …5678", "Cathay United Bank via TDCC e-Passbook", "Bank", "TWD 15,200", "Cathay United Bank"],
  ["Yuanta Securities · Investment account · 9876543", "Yuanta Securities via TDCC e-Passbook", "Brokerage", "TWD 500,000", "Yuanta Securities"],
];

const r = recorder(ev, "assets-accounts");
let browser;
try {
  if (state(ev).tdccOutcome !== "exclusions") {
    throw new Error("this journey needs the app launched with OCTOPUSBEAK_CDP_TDCC_OUTCOME=exclusions; run cleanup.sh and launch again");
  }
  let page; ({ browser, page } = await openApp(ev));
  const table = page.getByRole("table");
  const listed = async () => {
    const out = [];
    for (const row of await table.getByRole("row").all()) {
      const cells = (await row.getByRole("cell").allInnerTexts()).map((c) => c.trim());
      if (cells.length < 4) continue; // header and group rows
      const [name, sub] = cells[0].split("\n");
      const short = name.replace(/ · [12]$/, "").replace(/\d{10,}/, (n) => `…${n.slice(-4)}`);
      out.push([short, sub, ...cells.slice(1, 4)].map((c) => c.replace(/\s+/g, " ").trim()));
    }
    return out; // [name, sub-line, institution, type, balance]
  };
  const keys = (rows) => rows.map((row) => `${row[0]} ${row.at(-1)}`).sort().join(" / ");
  const expected = (accounts) => keys(accounts.map(([name, , , balance]) => [name, balance]));
  // The type column is uppercased by CSS.
  const assertListed = (rows, [name, institution, type, balance, by]) => {
    const row = rows.find((x) => x[0] === name && x[4] === balance);
    const ok = row && row[2] === institution && row[3].toLowerCase() === type.toLowerCase() &&  row[4] === balance && (!by || row[1] === `Counted by ${by}`);
    r.assert(`${name}: ${balance}${by ? `, counted by ${by}` : ""}`, ok, row ? row.join(" | ") : "row missing");
  };
  const filter = (name) => safeClick(page.getByRole("button", { name, exact: true }));
  const toggle = page.getByRole("button", { name: /^Counted through another source/ });

  await r.step(page, "01-open-assets", "click side-nav Assets", async () => {
    await safeClick(page.locator('nav.side-nav a[href="#/assets"]'));
    await table.getByText(counted[0][0]).waitFor({ timeout: 30_000 });
  });
  r.assert("side panel counts 5 accounts / 2 currencies", await page.getByText("5 accounts / 2 currencies").isVisible());
  if ((await toggle.getAttribute("aria-expanded")) === "true") await safeClick(toggle);
  let rows = await listed();
  r.assert("only the counted accounts are listed", keys(rows) === expected(counted), keys(rows));
  for (const account of counted) assertListed(rows, account);
  r.assert("the covered group says it holds 3 accounts", /3 accounts/.test(await toggle.innerText()));

  await r.step(page, "02-filter-foreign", "click Foreign filter", () => filter("Foreign"));
  rows = await listed();
  r.assert("Foreign filter shows only the USD account", keys(rows) === expected([counted[2]]), keys(rows));

  await r.step(page, "03-filter-all", "click All Assets filter", () => filter("All Assets"));
  await r.step(page, "04-show-covered", "expand Counted through another source", async () => {
    await safeClick(toggle);
    await table.getByText(`Counted by ${covered[0][4]}`).waitFor({ timeout: 10_000 });
    await toggle.scrollIntoViewIfNeeded();
  });
  rows = await listed();
  r.assert("expanding adds exactly the covered accounts", keys(rows) === expected([...counted, ...covered]), keys(rows));
  for (const account of covered) assertListed(rows, account);
  await safeClick(toggle);
} catch (e) { r.assert("journey ran without exception", false, String(e).split("\n").slice(0, 3).join(" | ")); }
finally { r.finish(); await browser?.close(); }
