import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { brotliCompressSync } from "node:zlib";
import { origin, pages } from "./guides.ts";

const { load } = createRequire(new URL("./.preview/package.json",import.meta.url))("cheerio");
const external = new Set();
const preview = new URL(process.argv.slice(2).find(arg=>!arg.startsWith("--")) ?? "http://127.0.0.1:4319");
assert.ok(preview.hostname === "127.0.0.1" || preview.protocol === "https:");
assert.notEqual(preview.origin,origin);
async function read(route,status=200) {
  const url = new URL(route,preview);
  assert.equal(url.origin,preview.origin);
  const response = await fetch(url,{redirect:"manual",signal:AbortSignal.timeout(20000)});
  assert.equal(response.status,status,route);
  return response;
}
const map = load(await (await read("/sitemap.xml")).text(),{xml:true});
const urls = map("loc").map((_,el)=>map(el).text()).get();
const routes=["/", ...Object.keys(pages).map(s=>"/"+s), "/blog","/tags","/categories"];
assert.deepEqual(urls.sort(), routes.map(route=>origin+route).sort());
const titles=new Set(), descriptions=new Set(), failures=[], scripts=new Map(), links=new Set();
const anchors=new Map(), fragments=[];
for (const route of routes) {
  try {
    const response=await read(route);
    assert.match(response.headers.get("x-robots-tag"),/noindex/);
    const $=load(await response.text());
    anchors.set(route,$("[id]").toArray().map(node=>$(node).attr("id")));
    assert.equal($("html").attr("lang"),"en");
    assert.equal($("h1").length,1);
    assert.equal($('link[rel="canonical"]').attr("href")?.replace(/\/$/,""),(origin+route).replace(/\/$/,""));
    assert.equal($("title").length,1);
    assert.equal($('meta[name="description"]').length,1);
    assert.ok($("title").text() && $('meta[name="description"]').attr("content"));
    titles.add($("title").text());
    descriptions.add($('meta[name="description"]').attr("content"));
    const schemas=$('script[type="application/ld+json"]').toArray().map(el=>JSON.parse($(el).text()));
    assert.ok(schemas.some(s=>s["@type"]==="WebSite" && new URL(s.url).origin===origin));
    for (const el of $("a[href]")) {
      const link=new URL($(el).attr("href"),origin+route);
      if (link.origin!==origin) external.add(link.href);
      else {
        links.add(link.pathname+link.search);
        if(link.hash) fragments.push(link);
      }
    }
    let bytes=0;
    for (const src of new Set($("script[src]:not([nomodule])").map((_,el)=>$(el).attr("src")).get())) {
      if (!scripts.has(src)) scripts.set(src,brotliCompressSync(await (await read(src)).bytes()).length);
      bytes+=scripts.get(src);
    }
    console.log(route,bytes,"Brotli bytes in modern script tags");
    assert.ok(bytes>0 && bytes<=150*1024,"Initial JS exceeds 150 KiB");
  } catch(error) { failures.push([route,error.message]); }
}
for(const route of links) if(!routes.includes(route)) await (await read(route)).body.cancel();
for(const route of ["/admin","/login","/register","/api/mcp","/missing-page"]) await (await read(route,404)).body.cancel();
for(const route of ["/llms.txt","/llms-full.txt"]) {
  const summary=await (await read(route)).text();
  assert.ok(summary.includes("Standalone 2.1.1"));
  assert.ok(!summary.includes(preview.origin));
}
if (process.argv.includes("--external")) {
  for (const url of external) {
    assert.equal(new URL(url).protocol,"https:");
    for (let attempt=1;attempt<=3;attempt++) {
      try {
        const res=await fetch(url,{redirect:"manual",signal:AbortSignal.timeout(12000)});
        await res.body?.cancel();
        assert.equal(res.status,200,url+" "+res.status);
        console.log("200",url);
        break;
      } catch(error) {
        if (attempt===3) failures.push([url,error.message]);
        else await new Promise(resolve=>setTimeout(resolve,attempt*500));
      }
    }
  }
}
assert.deepEqual(failures,[]);
assert.equal(titles.size,routes.length);
assert.equal(descriptions.size,routes.length);


for(const link of fragments) assert.ok(anchors.get(link.pathname)?.includes(link.hash.slice(1)),link.href);
console.log("PASS reader preview");
