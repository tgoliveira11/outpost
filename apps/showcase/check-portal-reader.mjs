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
const result = await build({
  absWorkingDir:cwd, entryPoints:["src/outpost/home-journal.ts"], platform:"node",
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
      category_id int, cover_asset_id int, reading_time_minutes int, status text, public_order int);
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
  await pg.exec("UPDATE posts SET title='Changed' WHERE id=1");
  assert.equal((await get()).featuredPost.post.title,"Changed");
  await pg.exec("UPDATE posts SET status='unpublished' WHERE id=1");
  const next=await get();
  assert.equal(next.featuredPost.post.title,"Recent");
  assert.equal(next.recent.length,0);
  await pg.exec("DELETE FROM posts WHERE id=4");
  assert.deepEqual(await get(),{featuredPost:null,recent:[]});
  console.log("PASS product metadata, single reader statement, tags, update, revocation and empty journal");
} finally {
  delete globalThis.reader;
  await pg.close();
}
