import { readFileSync, lstatSync, readlinkSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const components = [];
const hash = createHash("sha256");
function walk(path) {
  const stat = lstatSync(path);
  const data = stat.isSymbolicLink() ? readlinkSync(path) :
    stat.isFile() ? readFileSync(path) : "";
  hash.update(JSON.stringify([path, stat.mode, stat.uid, stat.gid,
    createHash("sha256").update(data).digest("hex")]));
  if (stat.isDirectory()) {
    for (const name of readdirSync(path).sort()) walk(path + "/" + name);
  }
  if (/\/node_modules\/(?:@[^/]+\/)?[^/]+\/package.json$/.test(path) ||
      path === "/srv/package.json") {
    const {name, version, license} = JSON.parse(data);
    components.push({path, name, version, license});
  }
}
walk("/srv");
for (const name of ["@tgoliveira/outpost","@tgoliveira/secure-auth","pg"]) {
  assert(components.some(item => item.name === name));
}
const alpine = readFileSync("/lib/apk/db/installed","utf8").trim().split("\n\n").map(entry => ({
  name: entry.match(/^P:(.+)$/m)[1],
  version: entry.match(/^V:(.+)$/m)[1],
  license: entry.match(/^L:(.+)$/m)?.[1]
}));
assert(alpine.length);
console.log(JSON.stringify({platform:process.arch, node:process.version, alpine, components,
  normalizedServerSha256:hash.digest("hex")},null,2));
