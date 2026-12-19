import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compare } from "./compare.mjs";

test("an empty comparison cannot pass", () => {
  assert.throws(() => compare([]), /Incomplete/);
});

test("malformed evidence remains private", () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./compare.mjs", import.meta.url))],
    { input: "private raw observation", encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(), "Invalid or incomplete benchmark evidence");
});
