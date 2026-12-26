import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,realpathSync} from "node:fs";
import assert from "node:assert/strict";
import {tmpdir} from "node:os";
const root=realpathSync(process.argv[2]);
const v2="82056994d43a33060a27df1415bb3991307c174b";
const sha=process.argv[4]==="v2" ? v2 : "fb0ca8a4eeb55f660da28453b11af5c2650f5820";
assert(root.startsWith(realpathSync(tmpdir())+"/") && root.endsWith("/portal") && !process.env.VERCEL);
for (const file of ["catalog.ts","catalog-store.ts","catalog-read.ts",...(sha===v2?["catalog-request.ts"]:[])]) {
  const path="src/modules/public/"+file;
  const bytes=execFileSync("git",["-C",process.argv[3],"show",sha+":"+path]);
  assert(readFileSync(root+"/../"+path).equals(bytes));
  writeFileSync(root+"/"+path,bytes);
}
if(sha===v2){
  const site="src/app/sitemap.ts";
  const bytes=execFileSync("git",["-C",process.argv[3],"show",sha+":"+site]);
  assert(readFileSync(root+"/../"+site).equals(bytes));
  writeFileSync(root+"/"+site,bytes);
}
