// Offline regression check. Use the assembled portal and an in-memory database.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pages } from "./guides.ts";

const cwd = resolve(process.argv[2] ?? ".server-portal");
const require = createRequire(resolve(cwd, "package.json"));
const { build } = require("esbuild");
import { drizzle } from "drizzle-orm/pglite";
const read = path => readFileSync(resolve(cwd, "src", path), "utf8");
for (const file of ["layout.tsx","page.tsx",...Object.keys(pages).map(x=>x+"/page.tsx")]) {
  const source = read("app/(product)/"+file);
  assert.match(source,/productConfig/);
  assert.doesNotMatch(source,/getBlogConfig/);
}
assert.match(read("app/(public)/layout.tsx"), /getBlogConfig/);
assert.match(read("outpost/Showcase.tsx"), /@\/outpost\/home-journal/);
assert.match(read("outpost/home-journal.ts"), /@\/db\/get-reader/);
// Every renderable admin page must check the current request before loading data.
const routes = JSON.parse(readFileSync(new URL("./portal-routes.json",import.meta.url),"utf8"));
const admin = routes.filter(path=>path.startsWith("/admin/") && path.endsWith("/page"));
assert.ok(admin.length > 0);
for (const path of admin) {
  assert.match(read("app"+path+".tsx"),
    /^export default async function Admin\w+Page\([^\n]*\) \{\s*await requireAdminSession\(\);/m, path);
}
assert.match(read("app/admin/layout.tsx"), /await requireAdminSession\(\)/);
assert.match(read("modules/admin/authorization.ts"), /cache\(async function requireAdminSession\(/);
assert.match(read("app/robots.txt/route.ts"), /productConfig/);
assert.doesNotMatch(read("app/robots.txt/route.ts"), /getBlogConfig/);
assert.match(read("components/public/public-link.tsx"), /READER_LINK_PREFETCH !== "on"/);
assert.match(read("components/public/site-nav.tsx"), /from "\.\/public-link"/);
const result = await build({
  absWorkingDir:cwd, stdin:{ contents:`
    export { getHomePagePosts } from "./src/outpost/home-journal";
    export { journalPage } from "./src/outpost/journal-page";
    export { getPublicTagPage, getPublicCategoryPage, listPublishedPostsForFeed } from "./src/modules/public/public-posts.repository";
  `, resolveDir:cwd, loader:"ts"}, platform:"node",
  bundle:true, write:false, format:"cjs", packages:"external", alias:{"@":resolve(cwd,"src")},
  plugins:[{name:"offline",setup(builder){
    builder.onLoad({filter:/\/db\/get-reader\.ts$/},()=>({contents:"export const db=globalThis.reader"}));
    builder.onLoad({filter:/\/db\/get-db\.ts$/},()=>({contents:
      'export function publisherDb(){throw Error("Publisher used")} export const db=new Proxy({},{get(){throw Error("Editorial connection used")}})'}));
  }}]
});
const pg = new PGlite();
const queries = [];
globalThis.reader = drizzle(pg,{logger:{logQuery(query){queries.push(query)}}});
try {
  const mod = {exports:{}};
  new Function("module","require",result.outputFiles[0].text)(mod,require);
  await pg.exec(`
    CREATE TABLE posts(id int, title text, slug text, excerpt text, published_at timestamptz,
      updated_at timestamptz default now(), featured boolean default false, pinned boolean default false,
      category_id int, cover_asset_id int, reading_time_minutes int, status text, public_order int,
      content_markdown text,content_html_cache text,pinned_priority int,scheduled_at timestamptz,
      unpublished_at timestamptz,seo_title text,seo_description text,canonical_url text,
      og_title text,og_description text,og_asset_id int,created_by int,updated_by int,
      created_at timestamptz);
    CREATE TABLE assets(id int,post_id int, public_url text,alt_text text,width int,height int);
    CREATE TABLE categories(id int,name text,slug text,description text,created_at timestamptz,updated_at timestamptz);
    CREATE TABLE tags(id int,name text,slug text,created_at timestamptz,updated_at timestamptz);
    CREATE TABLE post_tags(post_id int,tag_id int);
    INSERT INTO posts(id,title,status,published_at,category_id,pinned) VALUES
      (1,'Visible','published',now()-interval '1 day',1,true),
      (2,'Draft','draft',now()-interval '1 day',null,false),
      (3,'Later','published',now()+interval '1 day',null,false),
      (4,'Recent','published',now()-interval '1 hour',null,false);
    INSERT INTO categories(id,name,slug) VALUES (1,'News','news');
    INSERT INTO tags(id,name,slug) VALUES (1,'Beta','beta'),(2,'Alpha','alpha');
    INSERT INTO post_tags VALUES (1,1),(1,2);
  `);
  const get = async () => {
    queries.length=0;
    const home=await mod.exports.getHomePagePosts();
    assert.equal(queries.length,1);
    assert.doesNotMatch(queries[0],/content_markdown|content_html_cache|blog_settings|from "assets"/);
    return home;
  };
  const {featuredPost,recent}=await get();
  assert.equal(featuredPost.post.title,"Visible");
  assert.equal(featuredPost.category.slug,"news");
  assert.deepEqual(featuredPost.tags.map(t=>t.slug),["alpha","beta"]);
  assert.deepEqual(recent.map(c=>c.post.title),["Recent"]);
  const snapshot = async (page=1, pageSize=50) => {
    queries.length=0;
    const result=await mod.exports.journalPage({page,pageSize});
    assert.equal(queries.length,1);
    assert.doesNotMatch(queries[0],/content_markdown|content_html_cache|storage_key/);
    return result;
  };
  assert.deepEqual((await snapshot()).items.map(x=>x.post.id),[4,1]);
  assert.equal((await snapshot(2,1)).items[0].tags.length,2);
  assert.equal(await snapshot(3,1),null);
  await pg.exec("INSERT INTO assets(id,post_id,public_url) VALUES(42,4,'https://example.invalid/cover'); UPDATE posts SET cover_asset_id=42 WHERE id IN (1,4)");
  const covered=await snapshot();
  assert.equal(covered.items[0].coverAsset.id,42);
  assert.equal(covered.items[1].coverAsset,null);
  await pg.exec("UPDATE posts SET cover_asset_id=NULL");
  for (const [method,slug] of [["getPublicTagPage","alpha"],["getPublicCategoryPage","news"]]) {
    queries.length=0;
    const page=await mod.exports[method](slug,{page:1,pageSize:10});
    assert.equal(queries.length,2);
    assert.equal(page.result.totalItems,1);
    assert.equal(page.result.items[0].tags.length,2);
  }
  await pg.exec("UPDATE posts SET status='published' WHERE id=2");
  assert.equal((await snapshot()).totalItems,3);
  await pg.exec("UPDATE posts SET status='draft' WHERE id=2");
  const feed = async () => {
    queries.length=0;
    const rows=await mod.exports.listPublishedPostsForFeed();
    assert.ok(queries.length<=3, "one list and at most one category and one tag read");
    return rows;
  };
  assert.deepEqual((await feed()).map(row=>row.post.id),[4,1]);
  await pg.exec("UPDATE tags SET name='Renamed' WHERE id=1; DELETE FROM post_tags WHERE tag_id=2");
  assert.deepEqual((await feed())[1].tags.map(tag=>tag.name),["Renamed"]);
  await pg.exec("UPDATE posts SET title='Changed' WHERE id=1");
  assert.equal((await get()).featuredPost.post.title,"Changed");
  assert.equal((await snapshot()).items[1].post.title,"Changed");
  await pg.exec("UPDATE posts SET status='unpublished' WHERE id=1");
  assert.deepEqual((await feed()).map(row=>row.post.id),[4]);
  assert.equal((await snapshot()).totalItems,1);
  const next=await get();
  assert.equal(next.featuredPost.post.title,"Recent");
  assert.equal(next.recent.length,0);
  await pg.exec("DELETE FROM posts WHERE id=4");
  assert.equal((await snapshot()).totalItems,0);
  assert.deepEqual(await get(),{featuredPost:null,recent:[]});
  console.log("PASS product metadata, single reader statement, tags, update, revocation and empty journal");
} finally {
  delete globalThis.reader;
  await pg.close();
}
