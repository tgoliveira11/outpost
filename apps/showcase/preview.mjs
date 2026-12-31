// Reassemble the pinned public reader in an empty directory. Never reuse a
// previous .reader tree, .vercel project, build outputs or environment files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";

assert.equal(process.argv.length,2,"Preview accepts no flags");
assert.notEqual(process.env.VERCEL_ENV,"production","Preview build only");
assert.ok(!existsSync(".preview"),"Use a fresh checkout without .preview");
const stage=mkdtempSync(".preview-stage-");
for (const file of ["assemble.mjs","guides.ts","check-routes.mjs",
  "Showcase.tsx","style.css","mark.svg","stack.svg"]) {
  copyFileSync(file,stage+"/"+file);
}
execFileSync(process.execPath,["assemble.mjs"],{cwd:stage,stdio:"inherit"});
const root=stage+"/preview/";
mkdirSync(root);
for (const file of ["src","packages/domutils-compat","public","LICENSE","package.json","package-lock.json","tsconfig.json",
  "next.config.ts","postcss.config.mjs","vercel.json","check-routes.mjs",".vercelignore"]) {
  cpSync(stage+"/.reader/"+file,root+file,{recursive:true});
}
const config=root+"next.config.ts";
const guarded=readFileSync(config,"utf8")
  .replace('process.env.VERCEL_ENV === "preview"', "true")
  .replace("const nextConfig:", 'if (process.env.VERCEL_ENV === "production") throw Error("Preview build only");\nconst nextConfig:');
assert.ok(guarded.includes('if (process.env.VERCEL_ENV === "production") throw Error("Preview build only")'));
assert.ok(guarded.includes('...(true ? [{key: "X-Robots-Tag", value: "noindex, nofollow"}] : [])'));
writeFileSync(config,guarded);
// Keep PostForge queries and rendering intact. No socket, driver or database URL.
writeFileSync(root+"src/db/get-db.ts",`
import { drizzle } from "drizzle-orm/pg-proxy";
import { authSchema } from "@tgoliveira/secure-auth/drizzle/schema";
import { blogSchema, type BlogSchema } from "@/db/blog-schema";
export const fullSchema = { ...authSchema, ...blogSchema };
export const db = drizzle(async sql => {
  if (!/^select\\s/i.test(sql)) throw Error("Preview accepts reads only");
  return { rows: [] };
}, {schema:fullSchema});
export type DbClient = typeof db;
export function publisherDb(): DbClient { throw Error("Preview has no publisher"); }
export type { BlogSchema };
export async function closeDb() {}
`);
// Unrouted Secure Auth code still typechecks against the postgres-js interface.
const auth=root+"src/lib/auth/secure-auth.ts";
writeFileSync(auth,readFileSync(auth,"utf8").replace('import { db } from "@/db/client";',
  'import { drizzle } from "drizzle-orm/postgres-js";\nimport { fullSchema } from "@/db/get-db";')
  .replace('  db,','  db: drizzle.mock({schema:fullSchema}),'));
assert.ok(readFileSync(auth,"utf8").includes("db: drizzle.mock("));
renameSync(root,".preview");
