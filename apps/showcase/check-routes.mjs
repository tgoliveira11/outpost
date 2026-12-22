import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pages } from "./guides.ts";

const manifest = JSON.parse(readFileSync(".reader/.next/server/app-paths-manifest.json", "utf8"));
const product = "(public)";
const routes = [
  "/"+product+"/page", "/_global-error/page", "/_not-found/page",
  ...Object.keys(pages).map(path => "/"+product+"/"+path+"/page"),
  ...["blog", "blog/[slug]", "categories", "categories/[slug]",
    "search", "tags", "tags/[slug]"].map(path => "/(public)/"+path+"/page"),
  ...["favicon.ico", "llms-full.txt", "llms.txt", "opengraph-image", "robots.txt",
    "rss.xml", "sitemap.xml"].map(path => "/"+path+"/route"),
];
assert.deepEqual(Object.keys(manifest).sort(), routes.sort());
console.log("Public PostForge route manifest matches the reader allowlist");
