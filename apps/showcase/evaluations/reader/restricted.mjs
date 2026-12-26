// Applied after selecting the upstream catalog version in a disposable tree.
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const root=realpathSync(process.argv[2]);
assert(root.startsWith(realpathSync(tmpdir())+"/") && !process.env.VERCEL);
function patch(file, changes){
  const path=realpathSync(root+"/"+file+".ts");
  assert(path.startsWith(root+"/"));
  let source=readFileSync(path,"utf8");
  for(const [pattern,to] of changes){
    const next=source.replace(pattern,to);
    assert.notEqual(next,source);
    source=next;
  }
  writeFileSync(path,source);
}
const [catalog,articles]=readFileSync(new URL("media-guard.mjs",import.meta.url),"utf8").split("// Check the companion");
patch("catalog",[
  ["  if (data.cards.some", "  if (!canUseCatalog(data)) return;\n  if (data.cards.some"],
  [/$/,"\n"+catalog.replace("(data)","(data: z.infer<typeof catalogSchema>)")],
]);
patch("catalog-writer",[
  [/^/, 'import { db as restricted } from "@/db/get-reader";\nimport { canUseCatalog } from "./catalog";\n'],
  ["  const client = publisherDb();","  const client = restricted;"],
  ["await client.select({ id: posts.id })", "await publisherDb().select({ id: posts.id })"],
  ["gt(posts.publishedAt, new Date())", "sql\x60\x24{posts.publishedAt} > statement_timestamp()\x60"],
  [/  const media = await client\.select[\s\S]*?  return JSON.stringify\(data\);/,
   "  const data = catalogSchema.parse({ cards, tags, categories, settings, media: [] });\n  if (!canUseCatalog(data)) return;\n  return JSON.stringify(data);"],
  [/    if \(promoted && process.env.READER_PREPARE_ON_WRITE[\s\S]*?\n    \}\n  \} catch/, "    void promoted;\n  } catch"],
]);
if(process.argv[3]!=="transaction")patch("article-snapshot",[
  ["if (matches(rows, snapshot))", "if (canUseArticles(rows) && matches(rows, snapshot))"],
  ["  const payload = JSON.stringify(rows);","  if (!canUseArticles(rows)) return;\n  const payload = JSON.stringify(rows);"],
  [/$/,"\n// Check the companion"+articles.replace("(rows)","(rows: Rows)")],
]);
// Use the same PostgreSQL clock and precision as the security-barrier views.
if (process.argv[3] !== "transaction") patch("public-posts.repository", [
  [/\.where\(publishedPostFilter\(\)\)/g,
    '.where(and(eq(posts.status, "published"), sql`${posts.publishedAt} <= statement_timestamp()`))'],
]);
