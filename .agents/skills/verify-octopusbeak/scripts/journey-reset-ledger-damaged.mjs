#!/usr/bin/env node
// Journey: Settings > Reset ledger dialog shows the damaged-ledger option. Run seed-damaged-ledger.sh first.
// Usage: node journey-reset-ledger-damaged.mjs <evidence-dir>. Opens the dialog and closes it with Cancel;
// NEVER presses the confirm button (it deletes fixture data).
import { openApp, recorder, safeClick } from "./lib.mjs";
const ev = process.argv[2]; if (!ev) { console.error("usage: journey-reset-ledger-damaged.mjs <evidence-dir>"); process.exit(2); }
const r = recorder(ev, "settings-reset-ledger-damaged");
let browser;
try {
  let page; ({ browser, page } = await openApp(ev));
  await r.step(page, "01-open-settings", "click side-nav Settings", async () => {
    await safeClick(page.locator('nav.side-nav a[href="#/settings"]'));
    await page.getByRole("button", { name: "Reset ledger", exact: true }).waitFor({ timeout: 30_000 });
  });
  await r.step(page, "02-open-dialog", "click Reset ledger", async () => {
    await safeClick(page.getByRole("button", { name: "Reset ledger", exact: true }));
    await page.getByRole("dialog", { name: "Reset ledger" }).waitFor({ timeout: 15_000 });
  });
  const dialog = page.getByRole("dialog", { name: "Reset ledger" });
  // Other options also mention damaged ledgers, so match the option's own checkbox.
  const option = dialog.getByRole("checkbox", { name: /^1 damaged ledger record/ });
  const listed = await option.waitFor({ state: "attached", timeout: 15_000 }).then(() => true, () => false);
  r.assert("damaged-ledger option is listed", listed && (await option.count()) === 1, listed ? "" : "no such checkbox; was seed-damaged-ledger.sh run?");
  r.assert("option hint text visible", await dialog.getByText(/^Records of damaged ledgers set aside earlier/).isVisible());
  await r.step(page, "03-dialog-text", "read dialog", async () => {
    if (listed) await dialog.getByText(/^Records of damaged ledgers set aside earlier/).scrollIntoViewIfNeeded();
  });
  await r.step(page, "04-cancel", "click Cancel", async () => {
    await safeClick(dialog.getByRole("button", { name: "Cancel", exact: true }));
    await dialog.waitFor({ state: "hidden", timeout: 10_000 });
  });
} catch (e) { r.assert("journey ran without exception", false, String(e).split("\n").slice(0, 3).join(" | ")); }
finally { r.finish(); await browser?.close(); }
