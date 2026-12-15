// Gives each linked git worktree its own development userData, CDP port and
// workflow diagnostics file, so `npm run desktop:dev` can run in several
// worktrees at once. The single-instance lock in electron/main.ts is per
// userData folder; this keeps that protection and only stops every worktree
// from sharing the one folder. The main checkout is left exactly as it was.
//
// Run as a worktree setup hook:   node scripts/worktree-dev-env.mjs setup
// Run as a worktree archive hook: node scripts/worktree-dev-env.mjs archive
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const WORKTREE_ENV_FILE = ".octopusbeak-dev.env";
/** The main checkout keeps Electron's usual 9222; worktrees search from here. */
export const WORKTREE_CDP_PORT_START = 9223;
const CDP_PORT_SEARCH_LIMIT = 100;

/** True when `root` is a linked worktree rather than the main checkout. */
export function isLinkedWorktree(root) {
  try {
    const [gitDir, commonDir] = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim().split(/\r?\n/u);
    return Boolean(gitDir && commonDir) && resolve(gitDir) !== resolve(commonDir);
  } catch {
    return false;
  }
}

/** A folder-safe name derived from the worktree directory. */
export function worktreeName(root) {
  const name = basename(resolve(root)).replace(/[^A-Za-z0-9._-]+/gu, "-").replace(/^[.-]+/u, "");
  return name || "worktree";
}

/** The per-worktree defaults, all absolute paths. */
export function worktreeDevDefaults(root, { home = homedir(), tmp = tmpdir() } = {}) {
  const name = worktreeName(root);
  return {
    OCTOPUSBEAK_USER_DATA: join(home, ".config", "OctopusBeak-dev", name),
    OCTOPUSBEAK_WORKFLOW_DIAGNOSTICS_FILE: join(tmp, `octopusbeak-workflow-failures-${name}.jsonl`),
  };
}

export function formatEnvFile(values) {
  const lines = [
    "# Written by scripts/worktree-dev-env.mjs for this worktree only; not committed.",
    "# Variables already set in the shell win over these.",
  ];
  for (const [key, value] of Object.entries(values)) lines.push(`${key}=${JSON.stringify(value)}`);
  return `${lines.join("\n")}\n`;
}

function readEnvFile(path) {
  return existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : null;
}

/**
 * Each launch holds 127.0.0.1:<CDP port + this offset> for its whole life as a
 * claim on that CDP port. The kernel lets only one process listen there and
 * frees it when the process ends, so two launches that start together never
 * pick the same port, and a crashed launch leaves nothing stale behind.
 */
export const CDP_PORT_CLAIM_OFFSET = 10_000;

/** Resolves to a listening server on 127.0.0.1:`port`, or null when it is taken. */
function listenOn(port) {
  return new Promise((resolveServer) => {
    const server = createServer();
    server.once("error", () => resolveServer(null));
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => resolveServer(server));
  });
}

/**
 * Claims `port` for this process: takes its claim port first, then checks the
 * CDP port itself is free so a non-OctopusBeak listener is skipped too. The
 * claim is unref'd, so it never keeps the process alive, and is released when
 * the process exits. Resolves to the claim, or null when `port` is unavailable.
 */
export async function claimCdpPort(port) {
  const claim = await listenOn(port + CDP_PORT_CLAIM_OFFSET);
  if (!claim) return null;
  const probe = await listenOn(port);
  if (!probe) {
    claim.close();
    return null;
  }
  await new Promise((resolveClose) => probe.close(resolveClose));
  claim.unref();
  return claim;
}

export async function findFreePort(start, { claim = claimCdpPort, limit = CDP_PORT_SEARCH_LIMIT } = {}) {
  for (let port = start; port < start + limit && port + CDP_PORT_CLAIM_OFFSET < 65_536; port += 1) {
    const held = await claim(port);
    if (held) return { port, claim: held };
  }
  throw new Error(`No free CDP port between ${start} and ${start + limit - 1}.`);
}

/**
 * The environment `desktop:dev` launches Electron with. Precedence, highest
 * first: the shell, the worktree's env file, the computed worktree defaults.
 * The main checkout without an env file gets `env` back unchanged.
 */
export async function resolveDesktopDevEnv({
  root,
  env = process.env,
  linked = isLinkedWorktree(root),
  home,
  tmp,
  claim,
}) {
  const fileValues = readEnvFile(join(root, WORKTREE_ENV_FILE));
  if (!fileValues && !linked) return { env, worktree: null };
  const merged = {
    ...(linked ? worktreeDevDefaults(root, { home, tmp }) : {}),
    ...fileValues,
    ...env,
  };
  if (!merged.OCTOPUSBEAK_CDP_PORT) {
    // The claim stays held by this process until it exits; nothing needs to release it.
    const { port } = await findFreePort(WORKTREE_CDP_PORT_START, { claim });
    merged.OCTOPUSBEAK_CDP_PORT = String(port);
  }
  return { env: merged, worktree: worktreeName(root) };
}

function setup(root) {
  if (!isLinkedWorktree(root)) {
    console.log(`[worktree-dev-env] ${root} is the main checkout; it keeps the default userData.`);
    return;
  }
  const file = join(root, WORKTREE_ENV_FILE);
  if (existsSync(file)) {
    console.log(`[worktree-dev-env] Keeping existing ${file}.`);
    return;
  }
  const values = worktreeDevDefaults(root);
  writeFileSync(file, formatEnvFile(values));
  console.log(`[worktree-dev-env] Wrote ${file}; userData: ${values.OCTOPUSBEAK_USER_DATA}`);
}

function archive(root) {
  const values = readEnvFile(join(root, WORKTREE_ENV_FILE))
    ?? (isLinkedWorktree(root) ? worktreeDevDefaults(root) : null);
  const userData = values?.OCTOPUSBEAK_USER_DATA;
  if (!userData || !existsSync(userData)) return;
  // A ledger cannot be recovered once deleted, so removing it stays a manual step.
  console.log(`[worktree-dev-env] This worktree's development data is kept at ${userData}; delete it yourself when it is no longer needed.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.env.ORCA_WORKTREE_PATH || process.cwd());
  const command = process.argv[2] ?? "setup";
  if (command === "setup") setup(root);
  else if (command === "archive") archive(root);
  else {
    console.error(`[worktree-dev-env] Unknown command "${command}"; use setup or archive.`);
    process.exitCode = 1;
  }
}
