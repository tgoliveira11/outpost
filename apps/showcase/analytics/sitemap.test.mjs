// node analytics/sitemap.test.mjs /path/to/assembled/portal
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(process.argv[2] ?? ".server-portal");
const { build } = createRequire(resolve(root, "package.json"))("esbuild");

test("sitemap uses the public canonical resolver on the primary and the live fallback", async () => {
  const repo = readFileSync(resolve(root, "src/modules/public/public-posts.repository.ts"), "utf8");
  assert.match(repo, /listPublishedSlugs\(\)[^}]+}\s*>>\s*\{\s*return db\s*\.select\(\{[^}]+canonicalUrl: posts.canonicalUrl \}\)\s*\.from\(posts\)\s*\.where\(publishedPostFilter\(\)\)/);
  const { outputFiles } = await build({
    absWorkingDir: root, entryPoints: ["src/app/sitemap.ts"], bundle: true,
    platform: "node", format: "esm", write: false,
    define: { "process.env.READER_DISCOVERY": '"true"' },
    plugins: [{ name: "isolated-reader", setup(builder) {
      builder.onLoad({ filter: /\/modules\/public\/(catalog|blog-config|public-posts.service)\.ts$/ }, () => ({
        contents: `
          export const readCatalog = async () => globalThis.sitemapFixture.catalog;
          export const getBlogConfig = async () => ({ baseUrl: "https://example.org" });
          export const listPublishedSlugs = async () => {
            globalThis.sitemapFixture.calls++;
            return globalThis.sitemapFixture.posts;
          };
          export const listPublicTags = async () => [];
          export const listPublicCategories = async () => [];
        `,
      }));
    }}],
  });
  const { default: sitemap } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
  const posts = [null, "https://other.example/a", "https://example.org/blog/0",
    "https://example.org/blog/3#anchor", "javascript:invalid"].map((canonicalUrl, i) => ({
    canonicalUrl, slug: String(i), id: i, updatedAt: new Date(), publishedAt: new Date(),
  }));
  const expected = [0, 3, 4].map(i => "https://example.org/blog/" + i);
  const urls = async () => (await sitemap()).map(row => row.url).filter(url => url.includes("/blog/"));
  const fixture = globalThis.sitemapFixture = { posts, calls: 0,
    catalog: { cards: posts.map(post => ({ post })), articles: posts.slice().reverse(), categories: [], tags: [] },
  };
  try {
    assert.deepEqual(await urls(), expected);
    fixture.catalog = { cards: [], articles: [], categories: [], tags: [] };
    assert.deepEqual(await urls(), []);
    assert.equal(fixture.calls, 0);
    fixture.catalog = undefined;
    assert.deepEqual(await urls(), expected);
    assert.equal(fixture.calls, 1);
  } finally {
    delete globalThis.sitemapFixture;
  }
});
