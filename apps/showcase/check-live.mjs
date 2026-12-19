import assert from "node:assert/strict";
import { pages } from "./guides.ts";

const origin = "https://outpost.tgoliveira11.tech";
const server = "https://outpost-server.vercel.app";
async function load(url, status=200) {
  for (let attempt=0; ; attempt++) {
    try {
      const res = await fetch(url, { redirect:"manual", signal:AbortSignal.timeout(24000) });
      if (res.status >= 500 && attempt < 2) {
        console.warn("Retrying", url, res.status);
        await res.body?.cancel();
        continue;
      }
      assert.equal(res.status,status,url);
      return res;
    } catch (error) {
      if (attempt >= 2 || error instanceof assert.AssertionError) throw error;
      console.warn("Retrying",url,error.cause?.code);
    }
  }
}
const sitemap = await (await load(origin+"/sitemap.xml")).text();
const failures = [];
for (const route of ["/",...Object.keys(pages).map(s=>"/"+s),"/blog","/categories","/tags","/search",
    "/robots.txt","/rss.xml","/llms.txt","/llms-full.txt","/mark.svg","/stack.svg","/opengraph-image"]) {
  try {
    const response = await load(origin+route);
    if (route === "/opengraph-image") {
      assert.match(response.headers.get("content-type"),/^image\/png/);
      await response.body.cancel();
    } else {
      const text = await response.text();
      assert.ok(text.length);
      assert.ok(!text.includes("http://localhost:3000"), "localhost in metadata");
      if (route==="/" || Object.hasOwn(pages,route.slice(1))) {
        const canonical = text.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
        assert.equal(canonical?.replace(/\/$/,""), (origin+route).replace(/\/$/,""));
        assert.ok(sitemap.includes("<loc>"+origin+route+"</loc>"),"missing sitemap entry");
        assert.match(text,/<h1[ >]/);
        assert.ok(text.includes('href="https://github.com/tgoliveira11/postforge">Powered by PostForge</a>'));
        for (const path of ["/login","/register"]) assert.ok(text.includes('href="'+path+'"'));
      }
    }
  } catch (error) { failures.push([route,error.message.slice(0,125)]); }
}
for (const path of ["/login", "/register"]) {
  const html = await (await load(origin+path)).text();
  assert.doesNotMatch(html, /@gmail\.com|postgres(?:ql)?:\/\//i);
  assert.match(html, path === "/login" ? /Sign in to Outpost/ : /invited publisher/);
}
const admin = await load(origin+"/admin",307);
const login = new URL(admin.headers.get("location"), origin);
assert.equal(login.origin+login.pathname, origin+"/login");
await admin.body?.cancel();
for (const [path,status] of [["/api/cron/outpost",process.argv.includes("--server-mail") ? 404 : 401],["/api/mcp",404],["/missing-page",404]]) {
  await (await load(origin+path,status)).body?.cancel();
}
assert.deepEqual(await (await load(origin+"/api/auth/session")).json(),{});
const readiness = await load(server+"/api/health");
assert.match(readiness.headers.get("cache-control"),/no-store/);
assert.deepEqual(await readiness.json(),{service:"outpost-server", status:"ok", messaging:"disabled"});
assert.deepEqual(failures,[]);
console.log("PASS portal, anonymous access boundaries, guides, metadata, public assets, excluded routes and Server readiness");
