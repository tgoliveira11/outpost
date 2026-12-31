import {assembleArticle} from "./article.mjs";
import {assembleDiscovery} from "./discovery.mjs";
import {readFileSync,writeFileSync,copyFileSync,realpathSync} from "node:fs";
import assert from "node:assert/strict";
export function assembleReader(portal){
const root=realpathSync(portal)+"/src/";
assert(root.endsWith("/.server-portal/src/"));
const pub="modules/public/";
const read=f=>readFileSync(root+f,"utf8");
const patch=(f,a,b)=>{const v=read(f);assert.notEqual(v,v.replace(a,b),f);writeFileSync(root+f,v.replace(a,b))};
const copy=(from,to)=>copyFileSync(new URL(from,import.meta.url),root+to);
for(const name of ["catalog-read","catalog-request","catalog","catalog-writer","client"])copy(name+".ts",pub+name+".ts");
copy("../writer.ts","db/projection-writer.ts");
const q=readFileSync(new URL("../public-projection.sql",import.meta.url),"utf8").split("$$")[1];
writeFileSync(root+pub+"projection.ts","export const publicPayload="+JSON.stringify("select ("+q+") result")+";\n");
patch("db/get-db.ts",/^/,'import {projectionWriter} from "./projection-writer";\n');
patch("db/get-db.ts","process.env.READER_WRITER_URL","projectionWriter(process.env)");
patch("db/get-db.ts","publisherClient = createPostgresClient(url);",'publisherClient = postgres(url,{ssl:"verify-full",max:1,connect_timeout:5});');
patch("db/get-reader.ts",/export function publisherDb\(\) \{[\s\S]*?\n\}/,'export function publisherDb(): never {throw Error("Reader cannot publish")}');
patch(pub+"catalog-store.ts","(undefined as string | undefined)",'process.env.READER_CATALOG');
// PostForge 0.7 adds a direct Blob index for missing topics and redirect aliases.
// A filtered public projection cannot prove that a topic is empty or an alias
// absent. Keep these lookups on the restricted reader, even under inherited flags.
const routes = pub+"reader-routes.ts";
assert(read(routes).includes("export async function missingTopic("));
assert(read(routes).includes("export async function lookupAlias("));
writeFileSync(root+routes,`// Outpost has no direct Blob route companion. Unknown requires a live lookup.
export async function missingTopic(_kind: "tags" | "categories", _slug: string) { return false; }
export async function lookupAlias(_path: string) { return undefined; }
`);
assert(!read(pub+"public-posts.repository.ts").includes('"@/db/get-db"'));
assert(read(pub+"public-posts.repository.ts").includes('"@/db/get-reader"'));
patch("modules/redirects/redirects.repository.ts",/await guardedRedirects\(\) \? await catalogWrite\(write\) : await write\(db\)/g,"await catalogWrite(write)");
patch(pub+"public-posts.service.ts","journalPage(options).then(page => page ?? repo.listPublishedPostBundlesPaginated(options))","readCatalog().then(async catalog => catalog ? paginate(catalog.cards, options) : await journalPage(options) ?? repo.listPublishedPostBundlesPaginated(options))");
copy("blog-config.ts",pub+"blog-config.ts");
copy("sitemap.ts","app/sitemap.ts");
copy("rss.ts","app/rss.xml/route.ts");
copy("home-journal.ts","outpost/home-journal.ts");
assembleArticle(root);
assembleDiscovery(root);
}
