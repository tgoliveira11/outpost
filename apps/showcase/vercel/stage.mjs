// Run only inside a disposable build checkout. Never stage a preview or editor.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
process.chdir(here);
assert.equal(process.env.VERCEL, "1");
assert.equal(process.env.VERCEL_ENV, "production");
assert.equal(process.env.VERCEL_GIT_REPO_OWNER, "tgoliveira11");
assert.equal(process.env.VERCEL_GIT_REPO_SLUG, "outpost");
assert.equal(process.env.VERCEL_GIT_COMMIT_REF, "main");
const json = file => JSON.parse(readFileSync(file, "utf8"));
assert.equal(json("package.json").name, "outpost-showcase-vercel");
// Restored local npm packages can also bring back their previous staging
// directory. Quarantine both paths outside the application before assembly.
const quarantine = mkdtempSync("../.discarded-stage-");
for (const path of ["../.server-portal", "packages"]) {
  if (lstatSync(path, { throwIfNoEntry: false })) {
    renameSync(path, quarantine + "/" + path.split("/").at(-1));
  }
}
execFileSync(process.execPath, ["assemble.mjs", "--portal"], { cwd: "..", stdio: "inherit" });
const source = "../.server-portal/";
assert.equal(json(source + "package.json").dependencies.next, json("package.json").dependencies.next);
const generated = json(source + "vercel.json");
const config = json("vercel.json");
for (const key of ["regions", "buildCommand", "framework"]) {
  assert.deepEqual(config[key], generated[key]);
}
assert.equal(config.installCommand, "node stage.mjs && " + generated.installCommand);
for (const file of readdirSync(source)) {
  if (file !== "vercel.json") renameSync(source + file, file);
}
