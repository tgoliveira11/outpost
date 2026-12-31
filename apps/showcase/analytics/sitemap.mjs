import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Run after assembleReader. Use exactly the canonical resolver used by public
// metadata and keep the same generation for article bodies and listing cards.
export function configureSitemap(root) {
  const repository = join(root, "src/modules/public/public-posts.repository.ts");
  const sitemap = join(root, "src/app/sitemap.ts");
  const original = readFileSync(repository, "utf8");
  const route = readFileSync(sitemap, "utf8");
  assert(original.includes('from "@/db/get-reader"'));
  const signature = "listPublishedSlugs(): Promise<Array<{ slug: string; updatedAt: Date }>>";
  const select = ".select({ slug: posts.slug, updatedAt: posts.updatedAt })";
  assert(original.includes(signature) && original.split(select).length === 2);
  assert(route.includes("posts: catalog.cards.map(c => c.post).sort("));
  assert(route.includes("    posts,\n    tags,"));
  const query = original
    .replace(signature, "listPublishedSlugs(): Promise<Array<{ slug: string; updatedAt: Date; canonicalUrl: string | null }>>")
    .replace(select, ".select({ slug: posts.slug, updatedAt: posts.updatedAt, canonicalUrl: posts.canonicalUrl })");
  const output = `import { articleCanonical } from "@/modules/public/canonical";
` + route
    .replace("  if (catalog) return buildSitemapEntries({", `  const isCanonical = (slug: string, override: string | null) => {
    const { automatic, effective } = articleCanonical(config.baseUrl, slug, override);
    return effective === automatic;
  };
  const included = new Set(catalog?.articles
    .filter(row => isCanonical(row.slug, row.canonicalUrl))
    .map(row => row.id));
  if (catalog) return buildSitemapEntries({`)
    .replace("posts: catalog.cards.map", "posts: catalog.cards.filter(c => included.has(c.post.id)).map")
    .replace("    posts,\n    tags,", "    posts: posts.filter(row => isCanonical(row.slug, row.canonicalUrl)),\n    tags,");
  assert(output.includes("const isCanonical ="));
  writeFileSync(repository, query);
  writeFileSync(sitemap, output);
}
