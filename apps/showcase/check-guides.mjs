import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pages, origin, example, versions, serverRelease, mcpPackage, mcpRegistry, mcpScan, standaloneRelease, launchSlug } from "./guides.ts";

const cwd = resolve(".reader");
const require = createRequire(resolve(cwd, "package.json"));
const { build } = require("esbuild");
const { load } = require("cheerio");
const { renderToStaticMarkup } = require("react-dom/server");
const pkg = JSON.parse(readFileSync(resolve(cwd, "node_modules/@tgoliveira/outpost/package.json")));
assert.equal(pkg.version, "2.1.1");
assert.equal(readFileSync(resolve(cwd,"src/outpost/guides.ts"),"utf8"),readFileSync("guides.ts","utf8"));
for (const key of Object.keys(pkg.exports)) {
  if (key !== ".") assert.ok(pages.reference[3].includes(key.slice(1)),key);
}
const result = execFileSync(process.execPath,["--input-type=module"],{cwd,input:example,encoding:"utf8"});
assert.match(result,/claimed: 1/);
assert.match(result,/kind: 'sent'/);

// Render the assembled reader with an empty journal. No database or HTTP calls.
const bundle = await build({
  absWorkingDir:cwd, stdin:{contents:`
    export * from "./src/outpost/Showcase";
    export * from "./src/modules/public/ai-discovery";
    export * from "./src/modules/public/sitemap";
  `,resolveDir:cwd}, bundle:true, write:false, platform:"node", format:"esm", jsx:"automatic",
  alias:{"@":resolve(cwd,"src")},loader:{".css":"empty"},
  plugins:[{name:"empty-journal",setup(builder){
    builder.onLoad({filter:/public-posts\.service\.ts$/},()=>({
      contents:"export async function getHomePagePosts(){return globalThis.journalFixture ?? {recent:[]}}"
    }));
  }}],
});
const site = await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const source={config:{baseUrl:origin,title:"Outpost",description:"Transactional email",rssEnabled:true},posts:[],tags:[],categories:[]};
const sitemap=new Set(site.buildSitemapEntries(source).map(entry=>entry.url));
const summaries=[site.buildLlmsTxt(source),site.buildLlmsFullTxt(source)];
assert.match(site.buildRobotsTxt(source.config),/Allow: \/\n/);
const rendered=new Map(), fragments=[];
const titles=new Set(), descriptions=new Set();
for (const slug of ["", ...Object.keys(pages)]) {
  const url=origin+"/"+slug;
  assert.ok(sitemap.has(url),url);
  for (const summary of summaries) {
    assert.ok(summary.includes("Standalone "+pkg.version));
    assert.ok(summary.includes("]("+url+")"),url);
  }
  const $=load(renderToStaticMarkup(slug ? site.Guide({slug}) : await site.Home()));
  rendered.set(url,$);
  if (!slug || slug === "agents") {
    for (const href of [mcpRegistry, mcpPackage, mcpScan]) {
      assert.equal($('main a[rel="noopener noreferrer"]').filter((_,el)=>$(el).attr("href")===href).length,1);
    }
    assert.ok($("main").text().includes("Security scan · Grade A by mcprush"));
    assert.equal($('[src*="mcprush.com"]').length,0);
  }
  if(!slug){
    for(const phrase of ["Standalone","Outpost Server","Model Context Protocol","Service Vault","Secure Auth","React admin","Resend","SMTP"])
      assert.ok($("main").text().includes(phrase),phrase);
    assert.equal($("details summary").length,3);
  }
  assert.equal($("h1").length,1);
  assert.equal($("main#main").length,1);
  assert.equal($("img:not([alt])").length,0);
  assert.ok($("footer").text().includes(pkg.version));
  for(const [name,version,url] of [["Standalone",versions.standalone,standaloneRelease],["Server",versions.server,serverRelease],["MCP",versions.mcp,mcpPackage]]){
    for(const area of ["header .versions","footer"]){
      const link=$(`${area} a[href="${url}"]`);
      assert.equal(link.length,1);
      assert.ok(link.text().includes(name+" "+version));
      assert.equal(link.text().includes("Pre-release"),name==="Server");
    }
  }
  if(!slug)assert.equal($(".launch a").attr("href"),serverRelease);
  if (slug) {
    assert.equal($("h1").text(),pages[slug][1]);
    titles.add($("h1").text());
    descriptions.add(pages[slug][2]);
  }
  for (const anchor of $("a")) {
    const target=new URL($(anchor).attr("href"),url);
    assert.equal(target.protocol,"https:");
    if (target.origin!==origin) continue;
    assert.ok(sitemap.has(origin+target.pathname)||target.pathname==="/rss.xml",target.href);
    if (target.hash) fragments.push(target);
  }
}
for(const target of fragments) assert.equal(rendered.get(origin+target.pathname)(target.hash).length,1,target.href);
assert.equal(titles.size,Object.keys(pages).length);
assert.equal(descriptions.size,titles.size);
console.log("PASS installed example, exports, empty journal, guides, internal navigation and discovery");

const articles=JSON.parse(readFileSync("journal/articles.json","utf8"));
const launch=articles.find(entry=>entry.slug===launchSlug);
assert.ok(launch?.title.includes(versions.server));
assert.ok(pages.roadmap[2].includes(versions.server));
assert.ok(pages.roadmap[3].includes("Vercel Queues"));
assert.ok(readFileSync("journal/"+launchSlug+".md","utf8").includes(serverRelease));
const bundles=articles.map(({title,slug,excerpt,category,tags},id)=>{
  const body=readFileSync("journal/"+slug+".md","utf8");
  for(const match of body.matchAll(/\]\((\/[^)]+)\)/g))assert.ok(sitemap.has(origin+match[1]));
  return {post:{title,slug,excerpt,id,readingTimeMinutes:2,publishedAt:"2026-12-19"},
    category:{name:category,slug:category.toLowerCase()},
    tags:tags.map(name=>({name,slug:name.toLowerCase()}))};
});
globalThis.journalFixture={featuredPost:bundles[0],recent:bundles.slice(1)};
const journal=load(renderToStaticMarkup(await site.Home()));
delete globalThis.journalFixture;
assert.equal(journal(".launch a").attr("href"),"/blog/"+launchSlug);
assert.equal(journal('#journal form[action="/search"] input[name=q]').length,1);
assert.equal(journal('#journal time').length,articles.length);
assert.equal(journal('#journal small').text().split("Featured").length,2);
for(const {slug,title} of articles)assert.equal(journal('#journal a[href="/blog/'+slug+'"]').text(),title);
console.log("PASS featured and recent article fixtures, manuscript links, search and reading metadata");
