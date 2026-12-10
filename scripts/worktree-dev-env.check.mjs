import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { promisify } from "node:util";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import test from "node:test";
import {
  WORKTREE_ENV_FILE,
  WORKTREE_CDP_PORT_START,
  claimCdpPort,
  findFreePort,
  formatEnvFile,
  isLinkedWorktree,
  resolveDesktopDevEnv,
  worktreeDevDefaults,
  worktreeName,
} from "./worktree-dev-env.mjs";

const scratch = (t) => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "worktree-dev-env-check-")));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
};
const allFree = async () => ({});

test("tells a linked worktree from the main checkout", (t) => {
  const directory = scratch(t);
  const main = join(directory, "main");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "ignore" });
  execFileSync("git", ["init", "-q", main]);
  git(main, "-c", "user.name=check", "-c", "user.email=check@example.invalid", "commit", "-q", "--allow-empty", "-m", "init");
  git(main, "worktree", "add", "-q", join(directory, "feature"));
  assert.equal(isLinkedWorktree(main), false);
  assert.equal(isLinkedWorktree(join(directory, "feature")), true);
  assert.equal(isLinkedWorktree(directory), false, "a folder outside git is not a worktree");
});

test("derives folder-safe per-worktree paths", () => {
  assert.equal(worktreeName("/w/fix binance/"), "fix-binance");
  assert.equal(worktreeName("/w/.hidden"), "hidden");
  assert.deepEqual(worktreeDevDefaults("/w/feature-a", { home: "/h", tmp: "/t" }), {
    OCTOPUSBEAK_USER_DATA: "/h/.config/OctopusBeak-dev/feature-a",
    OCTOPUSBEAK_WORKFLOW_DIAGNOSTICS_FILE: "/t/octopusbeak-workflow-failures-feature-a.jsonl",
  });
});

test("the env file round-trips paths with spaces", () => {
  const values = { OCTOPUSBEAK_USER_DATA: "/h/My Data/feature" };
  assert.deepEqual({ ...parseEnv(formatEnvFile(values)) }, values);
});

test("the main checkout launches with the shell environment unchanged", async (t) => {
  const env = { PATH: "/bin" };
  const result = await resolveDesktopDevEnv({ root: scratch(t), env, linked: false, claim: allFree });
  assert.equal(result.env, env);
  assert.equal(result.worktree, null);
});

test("a worktree without an env file still gets its own data and port", async (t) => {
  const root = join(scratch(t), "feature-b");
  const { env, worktree } = await resolveDesktopDevEnv({
    root, env: {}, linked: true, home: "/h", tmp: "/t", claim: async (port) => (port > WORKTREE_CDP_PORT_START ? {} : null),
  });
  assert.equal(worktree, "feature-b");
  assert.equal(env.OCTOPUSBEAK_USER_DATA, "/h/.config/OctopusBeak-dev/feature-b");
  assert.equal(env.OCTOPUSBEAK_CDP_PORT, String(WORKTREE_CDP_PORT_START + 1));
});

test("the shell wins over the env file, which wins over the defaults", async (t) => {
  const root = scratch(t);
  writeFileSync(join(root, WORKTREE_ENV_FILE), formatEnvFile({
    OCTOPUSBEAK_USER_DATA: "/from/file",
    OCTOPUSBEAK_WORKFLOW_DIAGNOSTICS_FILE: "/from/file.jsonl",
  }));
  const { env } = await resolveDesktopDevEnv({
    root,
    env: { OCTOPUSBEAK_USER_DATA: "/from/shell", OCTOPUSBEAK_CDP_PORT: "9555" },
    linked: true, home: "/h", tmp: "/t", claim: allFree,
  });
  assert.equal(env.OCTOPUSBEAK_USER_DATA, "/from/shell");
  assert.equal(env.OCTOPUSBEAK_WORKFLOW_DIAGNOSTICS_FILE, "/from/file.jsonl");
  assert.equal(env.OCTOPUSBEAK_CDP_PORT, "9555");
});

test("the CDP port search skips ports in use and gives up past its limit", async () => {
  assert.equal((await findFreePort(9300, { claim: async (port) => (port === 9302 ? {} : null) })).port, 9302);
  await assert.rejects(findFreePort(9300, { claim: async () => null, limit: 3 }), /9300 and 9302/u);
});

test("setup writes the env file only in a linked worktree and keeps an existing one", (t) => {
  const directory = scratch(t);
  const main = join(directory, "main");
  const feature = join(directory, "feature-c");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "ignore" });
  execFileSync("git", ["init", "-q", main]);
  git(main, "-c", "user.name=check", "-c", "user.email=check@example.invalid", "commit", "-q", "--allow-empty", "-m", "init");
  git(main, "worktree", "add", "-q", feature);
  const script = new URL("./worktree-dev-env.mjs", import.meta.url).pathname;
  const run = (worktreePath) => execFileSync(process.execPath, [script, "setup"], {
    env: { ...process.env, ORCA_WORKTREE_PATH: worktreePath, HOME: directory },
    stdio: "ignore",
  });

  run(main);
  assert.throws(() => readFileSync(join(main, WORKTREE_ENV_FILE)));

  run(feature);
  const written = parseEnv(readFileSync(join(feature, WORKTREE_ENV_FILE), "utf8"));
  assert.equal(written.OCTOPUSBEAK_USER_DATA, join(directory, ".config", "OctopusBeak-dev", "feature-c"));

  writeFileSync(join(feature, WORKTREE_ENV_FILE), "OCTOPUSBEAK_USER_DATA=/kept\n");
  run(feature);
  assert.equal(readFileSync(join(feature, WORKTREE_ENV_FILE), "utf8"), "OCTOPUSBEAK_USER_DATA=/kept\n");
});

// A start far from 9223 keeps these real-socket checks clear of running apps.
// The claim port (start + 10 000) must also be a valid port, and both stay below
// Linux's ephemeral range (32768 up) so outgoing connections do not take them.
const REAL_START = 20_000 + Math.floor(Math.random() * 270) * 10;

test("launches that start at the same moment claim different CDP ports", async () => {
  const script = new URL("./worktree-dev-env.mjs", import.meta.url).href;
  // Each child claims a port, reports it, then holds it until the others have reported.
  const source = `
    const { findFreePort } = await import(${JSON.stringify(script)});
    const { port } = await findFreePort(${REAL_START}, { limit: 10 });
    console.log(port);
    await new Promise((r) => setTimeout(r, 1500));
  `;
  const run = promisify(execFile);
  const outputs = await Promise.all(Array.from({ length: 4 }, () =>
    run(process.execPath, ["--input-type=module", "-e", source])));
  const ports = outputs.map(({ stdout }) => Number(stdout.trim()));
  assert.equal(new Set(ports).size, ports.length, `ports collided: ${ports.join(", ")}`);
});

test("a claim skips a port another program is listening on and frees it on close", async (t) => {
  const busy = createServer();
  await new Promise((r) => busy.listen(REAL_START + 5, "127.0.0.1", r));
  t.after(() => busy.close());
  assert.equal(await claimCdpPort(REAL_START + 5), null);

  const claim = await claimCdpPort(REAL_START + 6);
  assert.ok(claim);
  assert.equal(await claimCdpPort(REAL_START + 6), null, "a held claim is not handed out twice");
  await new Promise((r) => claim.close(r));
  const again = await claimCdpPort(REAL_START + 6);
  assert.ok(again, "a released claim can be taken again");
  again.close();
});
