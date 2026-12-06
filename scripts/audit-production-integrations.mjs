/**
 * Audits the production integration profile from the root lockfile.
 *
 * Pins exact versions of root `dependencies` and `peerDependencies`,
 * including optional integration peers, as production dependencies of a
 * temporary package. Writes that lock with
 * `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`,
 * then runs `npm audit --package-lock-only --ignore-scripts --omit=dev --audit-level=high --json`.
 *
 * A peer named in the lock root without an exact `node_modules/<name>`
 * version fails this process. npm's status is preserved. Only the temporary
 * directory created here is removed.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function prefix(message) {
  return `audit-production-integrations: ${message}`;
}

function readLock() {
  const lockPath = join(repoRoot, "package-lock.json");
  let lock;
  try {
    lock = JSON.parse(readFileSync(lockPath, "utf8"));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`could not read package-lock.json: ${detail}`);
  }
  const packages = lock && lock.packages;
  if (!packages || typeof packages !== "object" || Array.isArray(packages)) {
    throw new Error("package-lock.json has no packages map");
  }
  const root = packages[""];
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    throw new Error("package-lock.json has no root package");
  }
  return packages;
}

function names(root, field) {
  const value = root[field];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`package-lock.json root ${field} is missing`);
  }
  return Object.keys(value);
}

function exactVersion(packages, name, kind) {
  const key = `node_modules/${name}`;
  const entry = packages[key];
  const version = entry && typeof entry === "object" && !Array.isArray(entry) ? entry.version : undefined;
  if (typeof version !== "string" || !EXACT_VERSION.test(version)) {
    throw new Error(`${kind} "${name}" has no exact resolved version in package-lock.json (${key})`);
  }
  return version;
}

function pinnedDependencies(packages) {
  const root = packages[""];
  const peerNames = names(root, "peerDependencies");
  if (peerNames.length === 0) {
    throw new Error("package-lock.json root peerDependencies is empty; refusing to omit integration peers");
  }
  const dependencyNames = names(root, "dependencies");
  const pinned = new Map();
  for (const name of peerNames) pinned.set(name, exactVersion(packages, name, "peer"));
  for (const name of dependencyNames) {
    const version = exactVersion(packages, name, "dependency");
    const previous = pinned.get(name);
    if (previous !== undefined && previous !== version) {
      throw new Error(`dependency "${name}" resolved to ${version} but peer resolved to ${previous}`);
    }
    pinned.set(name, version);
  }
  const dependencies = {};
  for (const name of [...pinned.keys()].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))) {
    dependencies[name] = pinned.get(name);
  }
  return dependencies;
}

function runNpm(args, cwd) {
  const result = spawnSync("npm", args, {
    cwd,
    env: process.env,
    shell: false,
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (result.error) {
    throw new Error(`could not start npm ${args.join(" ")}: ${result.error.message}`);
  }
  if (result.signal) {
    throw new Error(`npm ${args.join(" ")} terminated by signal ${result.signal}`);
  }
  return result.status === null ? 1 : result.status;
}

function main() {
  let tempDir;
  try {
    const dependencies = pinnedDependencies(readLock());
    tempDir = mkdtempSync(join(tmpdir(), "outpost-production-integrations-"));
    writeFileSync(join(tempDir, "package.json"), `${JSON.stringify({
      name: "outpost-production-integrations-audit",
      private: true,
      dependencies,
    }, null, 2)}\n`);
    const installStatus = runNpm([
      "install",
      "--package-lock-only",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    ], tempDir);
    if (installStatus !== 0) {
      process.exitCode = installStatus;
      return;
    }
    const auditStatus = runNpm([
      "audit",
      "--package-lock-only",
      "--ignore-scripts",
      "--omit=dev",
      "--audit-level=high",
      "--json",
    ], tempDir);
    if (auditStatus !== 0) process.exitCode = auditStatus;
  } catch (error) {
    console.error(prefix(error instanceof Error ? error.message : String(error)));
    if (!process.exitCode) process.exitCode = 1;
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
}

main();
