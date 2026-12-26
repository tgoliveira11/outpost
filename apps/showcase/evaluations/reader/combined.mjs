// Only adapt fresh disposable copies after the v2 and restricted overlays.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,realpathSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
const root=realpathSync(process.argv[2]);
assert(root.startsWith(realpathSync(tmpdir())+"/") && root.endsWith("/portal") && !process.env.VERCEL);
const pub=join(root,"src/modules/public");
for(const file of ["catalog-oidc.ts","catalog-store.ts","catalog-read.ts"]){
  const input=join(root,"../src/op-oidc-local",file);
  writeFileSync(join(pub,file),readFileSync(input));
}
function patch(file,edits){
  const path=join(pub,file);
  let body=readFileSync(path,"utf8");
  for(const [from,to] of edits){
    const next=body.replace(from,to);
    assert.notEqual(next,body,file);
    body=next;
  }
  writeFileSync(path,body);
}
const placeholder=/\(process\.env\.VERCEL \? undefined : "true"\)/g;
patch("blog-config.ts",[[placeholder,"process.env.READER_CATALOG_READS"]]);
patch("article-snapshot.ts",[[placeholder,"process.env.READER_ARTICLES"]]);
patch("catalog-writer.ts",[
  ['if (process.env.VERCEL) throw Error("Offline rehearsal only");',
   `if (process.env.READER_CATALOG !== "true") {
    if (process.env.READER_CATALOG_READS === "true") throw Error("Inconsistent reader flags");
    return db.transaction(write);
  }
  if (process.env.READER_CATALOG_AUTH !== "oidc" || process.env.READER_CATALOG_STORE !== "private") throw Error("Private OIDC store required");`],
  [/    if \(!target.file\).*\n    await replaceObject\(.*"blocked"\);/, ""],
  [/        await replaceObject\(.*"\.generation".*;/, ""],
]);
