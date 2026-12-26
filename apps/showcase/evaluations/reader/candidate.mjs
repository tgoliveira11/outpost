// Adapt only a disposable copy of the Outpost assembly to an immutable PF archive.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const repo = process.argv[2];
const revision = "253440cedf9751d1ab717a55ec8e10cfa207ba75";
const git = (...args) =>
  execFileSync("git", ["-C", repo, ...args], { maxBuffer: 80000000 });
assert(
  process.cwd().startsWith(realpathSync(tmpdir()) + "/") && !process.env.VERCEL,
);
assert.equal(
  git("rev-parse", revision + "^{tree}")
    .toString()
    .trim(),
  "6f4fb84f08213878df38d262ceded3eee5310c40",
);
const archive = git(
  "archive",
  "--format=tar.gz",
  "--prefix=postforge-" + revision + "/",
  revision,
);
writeFileSync("candidate.tar.gz", archive, { flag: "wx" });
function patch(file, ...changes) {
  let s = readFileSync(file, "utf8");
  for (const [from, to] of changes) {
    const next = s.replace(from, to);
    assert.notEqual(next, s, file);
    s = next;
  }
  writeFileSync(file, s);
}
patch(
  "assemble.mjs",
  [/const revision = ".*";/, 'const revision = "' + revision + '";'],
  [
    /const digest = ".*";/,
    'const digest = "' +
      createHash("sha256").update(archive).digest("hex") +
      '";',
  ],
  [
    /  const archive = execFileSync.*/,
    '  const archive = readFileSync("candidate.tar.gz");',
  ],
  [
    /^  save\("next.config.ts", read\("next.config.ts"\).replace\("  turbopack:".*$/m,
    "",
  ],
);
patch(
  "portal-auth.mjs",
  [
    /  await configureLogin\(edit\);[\s\S]*?  await configureLogout\(edit\);/,
    "",
  ],
  [
    /  \/\/ A layout and its page[\s\S]*?  \/\/ buildRobotsTxt/,
    "  // buildRobotsTxt",
  ],
  [
    'afterLoginPath: "/admin",\\n});',
    'afterLoginPath: "/admin",\\n  afterLogoutPath: "/signed-out",\\n});',
  ],
);
patch("portal-routes.json", [
  '"/account-deleted/page",',
  '"/signed-out/page", "/account-deleted/page",',
]);
execFileSync(process.execPath, ["assemble.mjs", "--portal"], {
  stdio: "inherit",
});
