// Shared helpers: state, process-tree checks, guarded driving, evidence writing.
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const state = (ev) => JSON.parse(readFileSync(join(ev, "run.json"), "utf8"));
export const saveState = (ev, patch) => writeFileSync(join(ev, "run.json"), JSON.stringify({ ...state(ev), ...patch }, null, 2));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** [{pid, ppid, args}] for every process. */
export function processes() {
  return execFileSync("ps", ["-eo", "pid=,ppid=,args="], { encoding: "utf8" }).split("\n").filter(Boolean).map((l) => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
    return { pid: +m[1], ppid: +m[2], args: m[3] };
  });
}
export function descendants(root, procs = processes()) {
  const out = new Set(); let frontier = [root];
  while (frontier.length) {
    const next = procs.filter((p) => frontier.includes(p.ppid) && !out.has(p.pid)).map((p) => p.pid);
    next.forEach((p) => out.add(p)); frontier = next;
  }
  return out;
}
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** pid listening on 127.0.0.1:<port>, or null. */
export function portOwner(port) {
  const out = execFileSync("ss", ["-ltnpH", `sport = :${port}`], { encoding: "utf8" });
  const m = out.match(/pid=(\d+)/);
  return m ? { pid: +m[1], line: out.trim() } : null;
}
export const cwdOf = (pid) => { try { return execFileSync("readlink", [`/proc/${pid}/cwd`], { encoding: "utf8" }).trim(); } catch { return null; } };

export async function connect(ev) {
  const s = state(ev);
  const { chromium } = await import(pathToFileURL(join(s.repo, "node_modules/playwright/index.mjs")).href);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${s.port}`);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent("page", { timeout: 60_000 });
  return { browser, page, s };
}

/** connect() for a journey: reload first, so a dialog or filter left by an earlier run cannot block it. */
export async function openApp(ev) {
  const app = await connect(ev);
  await app.page.reload();
  await app.page.locator("nav.side-nav").waitFor({ timeout: 60_000 });
  return app;
}

// Controls that start a collection or sync (now or on a schedule), register a device, download, or delete.
// The fixture sign-in details are inert, but a sync still launches a real automation. Exact accessible names
// from the en and zh-TW copy. "Save changes" starts the first collection during onboarding, so it is
// refused everywhere rather than guessing whether onboarding is active.
const FORBIDDEN = new RegExp("^(" + [
  "Run", "Run again", "Sync", "Sync all", "Sync again", "Start sync", "Retry", "Try again",
  "Retry workflow", "Collect every source now", "Save changes", "Daily scheduled collection",
  "Register this device", "Register again", "Submit code", "Check now", "Retry download",
  "Download (browser|again|update|official installer).*", "Delete.*",
  "執行", "重新執行", "同步", "同步全部", "重新同步", "開始同步", "重試", "再試一次",
  "立即收集所有來源", "儲存變更", "每日排程收集",
  "註冊此裝置", "重新註冊", "送出驗證碼", "立即檢查", "重試下載",
  "(下載瀏覽器|重新下載|下載更新|下載官方安裝程式).*", "刪除.*",
].join("|") + ")$");

/** The only way a journey clicks: refuses by the control's own accessible name, and when it has none. */
export async function safeClick(locator) {
  await locator.waitFor({ timeout: 30_000 });
  // A control can be briefly hidden from the accessibility tree while the app loads.
  let line, name;
  for (let tries = 0; tries < 50 && !name; tries++) {
    if (tries) await sleep(200);
    line = (await locator.ariaSnapshot()).split("\n")[0];
    name = line.match(/^- '?[a-z]+ "((?:[^"\\]|\\.)*)"/)?.[1]?.trim();
  }
  if (!name) throw new Error(`refused: no accessible name to check (${line})`);
  if (FORBIDDEN.test(name)) throw new Error(`refused: "${name}" is a forbidden control`);
  await locator.click();
}

/** Evidence recorder: every step is logged to steps.jsonl with its artifact paths. */
export function recorder(ev, feature) {
  const dir = join(ev, feature);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const log = (o) => appendFileSync(join(dir, "steps.jsonl"), JSON.stringify({ t: new Date().toISOString(), feature, ...o }) + "\n");
  return {
    dir, log,
    async step(page, id, action, fn) {
      await fn();
      await page.waitForTimeout(400);
      const png = join(dir, `${id}.png`), aria = join(dir, `${id}.aria.txt`);
      await page.screenshot({ path: png });
      writeFileSync(aria, await page.locator("body").ariaSnapshot());
      log({ id, action, url: page.url(), screenshot: png, aria });
    },
    assert(name, ok, detail = "") { log({ assertion: name, ok: !!ok, detail }); if (!ok) { process.exitCode = 1; console.error(`FAIL ${name} ${detail}`); } else console.log(`ok   ${name}`); return !!ok; },
    finish() { writeFileSync(join(dir, "result.txt"), process.exitCode ? "FAIL\n" : "PASS\n"); },
  };
}
