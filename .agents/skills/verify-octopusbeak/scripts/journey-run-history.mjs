#!/usr/bin/env node
// Journey: Automation > Run history (read-only). Usage: node journey-run-history.mjs <evidence-dir>
// The seeded runs show in the Automation table AND in the Run history dialog, and the Failed filter
// narrows the dialog. Never presses Run / Run again / Sync all.
import { openApp, recorder, safeClick, state } from "./lib.mjs";
const ev = process.argv[2]; if (!ev) { console.error("usage: journey-run-history.mjs <evidence-dir>"); process.exit(2); }
const r = recorder(ev, "automation-run-history");
let browser;
try {
  let page; ({ browser, page } = await openApp(ev));
  // The TDCC fixture variable adds a third seeded run.
  const tdcc = { exclusions: "partial", "device-registration-required": "failed", "provider-protocol-outdated": "failed" }[state(ev).tdccOutcome];
  const seeded = { "Taipei Fubon Bank": "partial", "E.SUN Bank": "failed", ...(tdcc && { "TDCC e-Passbook": tdcc }) };
  const total = Object.keys(seeded).length;
  const failed = Object.keys(seeded).filter((name) => seeded[name] === "failed").sort();
  const rowOf = (scope, name) => scope.getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });
  const assertRows = async (where, scope) => {
    for (const [name, status] of Object.entries(seeded)) {
      const cells = await rowOf(scope, name).getByRole("cell").allInnerTexts();
      r.assert(`${where}: ${name} is ${status}`, cells.some((c) => c.split("\n")[0].trim().toLowerCase() === status), cells.join(" | ").replace(/\n/g, " "));
    }
  };

  await r.step(page, "01-open-automation", "click side-nav Automation", async () => {
    await safeClick(page.locator('nav.side-nav a[href="#/automation"]'));
    await page.getByRole("heading", { name: "Sync data" }).waitFor({ timeout: 30_000 });
  });
  await assertRows("table", page);

  const dialog = page.getByRole("dialog", { name: "Run history" });
  await r.step(page, "02-open-run-history", "click Run history", async () => {
    await safeClick(page.getByRole("button", { name: "Run history", exact: true }));
    await rowOf(dialog, "E.SUN Bank").waitFor({ timeout: 15_000 });
  });
  r.assert(`dialog lists ${total} tasks`, (await dialog.getByText(`${total} tasks`, { exact: true }).count()) === 1);
  await assertRows("dialog", dialog);
  r.assert("dialog shows E.SUN Bank error code workflow-failed", /workflow-failed/.test(await rowOf(dialog, "E.SUN Bank").innerText()));

  await r.step(page, "03-filter-failed", "click Failed filter", async () => {
    await safeClick(dialog.getByRole("button", { name: /^Failed\s*\d*$/ }));
  });
  const rows = dialog.getByRole("row").filter({ has: page.getByRole("cell") });
  const shown = (await Promise.all((await rows.all()).map((row) => row.getByRole("cell").first().innerText()))).map((t) => t.trim()).sort();
  r.assert("Failed filter leaves only the failed tasks", shown.join() === failed.join(), `shown=${shown.join(", ")}`);

  await r.step(page, "04-close", "close dialog with Escape", async () => { await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden", timeout: 10_000 }); });
  r.assert("back on the Automation table", await page.getByRole("heading", { name: "Sync data" }).isVisible());
} catch (e) { r.assert("journey ran without exception", false, String(e).split("\n").slice(0, 3).join(" | ")); }
finally { r.finish(); await browser?.close(); }
