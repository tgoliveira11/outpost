// Run with Node 20 after the standalone build. Keep the consumer outside this
// checkout so package self-references and repository peers cannot mask failures.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "outpost-t12-"));
const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const lock = readJson(join(root, "package-lock.json"));
const pinned = name => name + "@" + lock.packages["node_modules/" + name].version;

function runFixture(name) {
  copyFileSync(new URL(name, import.meta.url), join(dir, name));
  execFileSync(process.execPath, [name, join(root, "drizzle")], { cwd: dir, stdio: "inherit" });
}

try {
  const [pack] = JSON.parse(execFileSync("npm", [
    "pack", "--json", "--ignore-scripts", "--pack-destination", dir,
  ], { cwd: root, encoding: "utf8" }));
  for (const { path } of pack.files) {
    assert.match(path, /^(dist\/.+|styles\.css|README\.md|AGENTS\.md|LICENSE|package\.json|agent-mcp\/(cli|server|contract)\.mjs)$/);
  }
  const tar = join(dir, pack.filename);
  console.log(pack.filename, "SHA-256", createHash("sha256").update(readFileSync(tar)).digest("hex"));
  writeFileSync(join(dir, "package.json"), '{"private":true}');
  function install(...peers) {
    execFileSync("npm", [
      "install", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund", tar, ...peers,
    ], { cwd: dir, stdio: "inherit" });
  }
  install();
  const installed = readJson(join(dir, "package-lock.json")).packages;
  assert.deepEqual(Object.keys(installed).sort(), ["", "node_modules/@tgoliveira/outpost", "node_modules/zod"]);
  runFixture("standalone.mjs");
  install(pinned("drizzle-orm"), pinned("@electric-sql/pglite"));
  runFixture("transaction.mjs");
  if (process.argv.includes("--http")) runFixture("http.mjs");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
