// Build an isolated composition from pinned upstream sources, never a deployment.
import { execFileSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const dir = realpathSync(process.argv[2]);
assert(dir.startsWith(realpathSync(tmpdir()) + "/") && !process.env.VERCEL);
const retry = "82056994d43a33060a27df1415bb3991307c174b";
const oidc = "4af79b1dc03a15feae801e876cdacd8cc08f1290";
const prefix = "src/modules/public/";
function install(file, revision, pairs = []) {
  let source = execFileSync("git", ["-C", process.argv[3], "show", revision + ":" + prefix + file], { encoding: "utf8" });
  for (const [from,to] of pairs) {
    const next = source.replace(from,to);
    assert.notEqual(next,source);
    source = next;
  }
  writeFileSync(dir + "/" + file,source,{flag:"wx"});
}
for(const file of ["catalog-oidc.ts","catalog-store.ts"]) install(file,oidc);
for(const file of ["catalog.ts","catalog-request.ts"]) install(file,retry);
install("catalog-read.ts",retry,[
  [/^/,`import { catalogOidc } from "./catalog-oidc";
import { createHash } from "node:crypto";

function identity(url: string) {
  if (process.env.READER_CATALOG_AUTH !== "oidc") throw Error("OIDC required");
  return catalogOidc(url).oidcToken;
}
`],
  ["process.env.READER_CATALOG_TOKEN !== token","identity(url) !== token"],
  ["const token = process.env.READER_CATALOG_TOKEN;","const token = identity(target.url);"],
  ["target.namespace, site]);","target.namespace, site, createHash('sha256').update(token).digest('hex')]);"],
]);
install("catalog-read.test.ts",retry,[
  ['vi.stubEnv("VERCEL", undefined);','vi.stubEnv("READER_CATALOG_TOKEN", undefined);'],
  ['READER_CATALOG_TOKEN: "synthetic",',`VERCEL: "1", VERCEL_ENV: "production", VERCEL_OIDC_TOKEN: "synthetic",
    READER_CATALOG_AUTH: "oidc", READER_BLOB_STORE_ID: "store_fixture",`],
  ['  "READER_CATALOG_TOKEN",','  "READER_CATALOG_TOKEN", "VERCEL_OIDC_TOKEN", "READER_BLOB_STORE_ID", "READER_CATALOG_AUTH",'],
  [/$/,`
it("never shares a result between different workload identities", async () => {
  const first = readCatalog();
  vi.stubEnv("VERCEL_OIDC_TOKEN","second");
  const second = readCatalog();
  expect(await first).toBeUndefined();
  expect(await second).toEqual(empty);
  expect(get).toHaveBeenCalledTimes(1);
});
`],
]);
