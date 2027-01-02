#!/usr/bin/env node
// Read-only check: is this instance ours, fixture-backed, and loaded? Usage: node doctor.mjs <evidence-dir> [--wait]
// Linux only. Exit 0 = safe to drive. Any failure exits 1: stop and report, do not drive.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { state, saveState, processes, descendants, alive, portOwner, cwdOf, connect, safeClick, sleep } from "./lib.mjs";

const ev = process.argv[2]; const wait = process.argv.includes("--wait");
if (!ev) { console.error("usage: doctor.mjs <evidence-dir> [--wait]"); process.exit(2); }
if (process.platform !== "linux") { console.error("doctor.mjs: Linux only"); process.exit(2); }
const results = []; let failed = false;
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? " — " + detail : ""}`); if (!ok) failed = true; return !!ok; };
const done = () => { writeFileSync(join(ev, "doctor.json"), JSON.stringify({ at: new Date().toISOString(), ok: !failed, results }, null, 2)); process.exit(failed ? 1 : 0); };

const deadline = Date.now() + (wait ? 240_000 : 0);
while (!existsSync(join(ev, "run.json")) && Date.now() < deadline) await sleep(1000);
if (!existsSync(join(ev, "run.json"))) { console.error(`FAIL no run.json in ${ev}; run launch.sh first`); process.exit(1); }
const s = state(ev);
// 1. launch process and its supervisor (scripts/desktop-dev.mjs) exist, and are ours.
let sup = null;
do {
  if (!alive(s.launchPid)) break;
  const procs = processes();
  sup = [...descendants(s.launchPid, procs)].map((p) => procs.find((x) => x.pid === p))
    .find((p) => p && /^node [^ ]*scripts\/desktop-dev\.mjs/.test(p.args) && cwdOf(p.pid) === s.repo);
  if (sup && portOwner(s.port)) break;
  await sleep(2000);
} while (Date.now() < deadline);
if (!check("launch process alive", alive(s.launchPid), `pid ${s.launchPid}`)) done();
if (!check("supervisor found under launch pid, cwd = worktree", sup, sup ? `pid ${sup.pid}` : "no scripts/desktop-dev.mjs descendant")) done();
// Remember the supervisor and Xvfb, so cleanup can still stop them if the launch process dies first.
const launched = descendants(s.launchPid);
const xvfb = processes().find((p) => launched.has(p.pid) && /^Xvfb /.test(p.args));
saveState(ev, { supervisorPid: sup.pid, ...(xvfb && { xvfbPid: xvfb.pid, xvfbArgs: xvfb.args }) });

// 2. port belongs to our process tree.
const owner = portOwner(s.port);
const tree = descendants(sup.pid);
check("port owned by our Electron", owner && tree.has(owner.pid), owner ? `pid ${owner.pid}, ${owner.line}` : `nothing listens on ${s.port}`);
if (failed) done();
check("port is loopback only", /127\.0\.0\.1:/.test(owner.line));

// 3. the profile is the fixture. Electron blanks its own /proc environ, so read the switches from the
//    supervisor that launched it, and confirm the app processes carry our data folder and port.
const env = Object.fromEntries(readFileSync(`/proc/${sup.pid}/environ`, "utf8").split("\0").filter((e) => /^(OCTOPUSBEAK_(USER_DATA|CDP_FIXTURE|CDP_PORT)|DISPLAY|WAYLAND_DISPLAY)=/.test(e)).map((e) => e.split(/=(.*)/s).slice(0, 2)));
check("env OCTOPUSBEAK_USER_DATA is our data folder", env.OCTOPUSBEAK_USER_DATA === s.dataDir, env.OCTOPUSBEAK_USER_DATA);
check("env OCTOPUSBEAK_CDP_FIXTURE=171", env.OCTOPUSBEAK_CDP_FIXTURE === "171");
check("env OCTOPUSBEAK_CDP_PORT matches", env.OCTOPUSBEAK_CDP_PORT === String(s.port));
check("data folder is under /tmp/octopusbeak-verify-", s.dataDir.startsWith("/tmp/octopusbeak-verify-"));
const appProcs = processes().filter((p) => tree.has(p.pid));
check("app processes carry --user-data-dir=<our data folder>", appProcs.some((p) => p.args.includes(`--user-data-dir=${s.dataDir}`)));
check("app processes carry --remote-debugging-port=<our port>", appProcs.some((p) => p.args.includes(`--remote-debugging-port=${s.port}`)));
if (s.headless) check("headless: app is on its own X display, no Wayland", env.DISPLAY && !env.WAYLAND_DISPLAY && appProcs.some((p) => p.args.includes("--ozone-platform=x11")), `DISPLAY=${env.DISPLAY}`);
if (failed) done();

// 4. the window has loaded and shows fixture content (Automation lists the seeded Fubon/E.SUN runs).
let conn;
try {
  conn = await connect(ev);
  const { page } = conn;
  const ua = await page.evaluate(() => navigator.userAgent);
  check("user agent is OctopusBeak", /OctopusBeak\//.test(ua), ua.match(/OctopusBeak\/[\d.]+/)?.[0]);
  await page.locator("nav.side-nav").waitFor({ timeout: 60_000 });
  check("window on app://octopusbeak", page.url().startsWith("app://octopusbeak/index.html"), page.url());
  const language = await page.evaluate(() => `${navigator.language} / ${document.documentElement.lang}`);
  check("UI language is English", /^en(-\S+)? \/ en$/.test(language), language);
  check("no route error", (await page.locator(".route-error").count()) === 0);
  check("no welcome overlay blocking", (await page.getByRole("button", { name: /Skip intro/ }).count()) === 0);
  await safeClick(page.locator('nav.side-nav a[href="#/automation"]'));
  const fixtureOk = await page.getByText("E.SUN Bank").first().waitFor({ timeout: 30_000 }).then(() => true, () => false)
    && (await page.getByText("Taipei Fubon Bank").count()) > 0;
  check("fixture marker: Automation lists Taipei Fubon Bank and E.SUN Bank", fixtureOk);
  await safeClick(page.locator('nav.side-nav a[href="#/overview"]'));
  saveState(ev, { electronPid: owner.pid, pids: [...tree] });
} catch (e) { check("CDP connect and load", false, String(e).split("\n")[0]); }
finally { await conn?.browser.close().catch(() => {}); }
done();
