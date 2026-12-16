import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright";
import { launchCheckBrowser } from "../check-browser.fixtures.ts";
import { openCardPopup } from "../../../workflows/esun-credit-card-statements.ts";
import { frameScope } from "../../../workflows/frame-scope.ts";

const LANDING_URL = "https://ebank.esunbank.com.tw/esb/";
const CARD_TRANS_URL = "https://iesc.esunbank.com/IESC/cardTrans";

let browser: Browser;
before(async () => {
  browser = await launchCheckBrowser();
});
after(async () => {
  await browser.close();
});

/**
 * E.SUN's signed-in landing page, reduced to the structure seen live on
 * 2026-12-05: the 刷卡明細 shortcut opens the card pages in a new tab, and
 * `reminder` opens the 變更密碼提醒 dialog a moment after load, whose
 * full-screen mask covers every shortcut until its 關閉 button is used.
 * The text is synthetic; nothing here is copied from an account.
 */
async function withLanding(reminder: boolean, body: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext();
  try {
    await context.route("https://iesc.esunbank.com/**", (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: "<p>card pages</p>" }));
    await context.route("https://ebank.esunbank.com.tw/**", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<style>
            .mib-modal { position: fixed; z-index: 780; }
            .mib-modal-mask { position: fixed; inset: 0; background: #888; opacity: .5; z-index: 800; }
            .mib-modal-container { position: fixed; top: 40%; left: 10%; width: 80%; z-index: 801; }
            .modal-close-button { width: 44px; height: 44px; }
          </style>
          <div class="btn-navigate-feature-block">
            <div class="btn-navigate-feature-container" role="link" aria-label="刷卡明細(另開分頁)" tabindex="0"
              onclick="window.open('${CARD_TRANS_URL}')">
              <span class="btn-navigate-label">刷卡明細</span>
            </div>
          </div>
          <div class="mib-modal" id="reminder" hidden>
            <div class="mib-modal-mask"></div>
            <dialog class="mib-modal-container" role="dialog" aria-modal="true">
              <div class="modal-close-button" role="button" aria-label="關閉" tabindex="0" onclick="closeReminder()"></div>
              <div class="modal-header">變更密碼提醒</div>
              <div class="modal-content"><div>synthetic reminder text</div></div>
              <div class="modal-footer">
                <button type="button" class="modal-default-button" onclick="changes += 1"><span>立即變更</span></button>
              </div>
            </dialog>
          </div>
          <script>
            window.changes = 0;
            function closeReminder() {
              document.querySelector("#reminder dialog").removeAttribute("open");
              document.getElementById("reminder").hidden = true;
            }
            if (${reminder}) setTimeout(() => {
              document.getElementById("reminder").hidden = false;
              document.querySelector("#reminder dialog").setAttribute("open", "");
            }, 200);
          </script>`,
      }));
    const page = await context.newPage();
    // The bank's 30 s default is what the live run hit; a short one keeps a failing run fast.
    page.setDefaultTimeout(5_000);
    await page.goto(LANDING_URL, { waitUntil: "domcontentloaded" });
    await body(page);
  } finally {
    await context.close();
  }
}

test("E.SUN's 變更密碼提醒 dialog is closed, not followed, before 刷卡明細 opens the card pages", () =>
  withLanding(true, async (page) => {
    await page.locator("#reminder dialog[open]").waitFor();
    const popup = await openCardPopup(frameScope(page, new AbortController().signal), "刷卡明細", "/IESC/cardTrans");
    assert.equal(popup.page.url(), CARD_TRANS_URL);
    assert.equal(await page.locator("#reminder dialog[open]").count(), 0);
    assert.equal(await page.evaluate(() => (window as unknown as { changes: number }).changes), 0);
  }));

test("E.SUN's card pages still open from a landing page without the reminder", () =>
  withLanding(false, async (page) => {
    const popup = await openCardPopup(frameScope(page, new AbortController().signal), "刷卡明細", "/IESC/cardTrans");
    assert.equal(popup.page.url(), CARD_TRANS_URL);
  }));
