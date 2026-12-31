import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

// The upstream page and metadata already share articlePage. Keep its rendering,
// related-post ranking and neighbor order. Replace only the storage path:
// details and cards must come from the same attested response.
export function assembleArticle(root) {
  // Only the validated primary may prove absence. Never skip the public
  // redirect lookup when a published slug disappears.
  const route = readFileSync(root + "app/(public)/blog/[slug]/page.tsx", "utf8");
  assert(route.includes('if ((await lookupPublished(slug)).state === "absent") return {};'));
  assert(route.includes("const lookup = redirectsRepo.findRedirectBySourcePathPublic;"));
  assert(route.includes("const projected = await articlePage(slug);"));
  const contract = readFileSync(root + "modules/public/reader-contract.ts", "utf8");
  assert(contract.includes("const snapshot = await readSnapshot();"));
  assert(contract.includes('if (!snapshot) return { state: "fallback" }'));
  const file = root + "modules/public/article-snapshot.ts";
  const source = readFileSync(file, "utf8");
  const start = source.indexOf("export const articlePage = cache(async (slug: string) => {");
  assert(start > 0, "Missing PostForge article loader");
  const guard = '  if ((undefined as string | undefined) !== "true") return;';
  const page = source.slice(start);
  assert(page.includes(guard) && page.includes("await articleRows(snapshot)"));
  assert(page.includes("digest(contentHtmlCache) !== htmlDigest"));
  const header = `import "server-only";
import { renderMarkdownToHtml } from "@/modules/markdown/markdown-renderer";
import { cache } from "react";
import { digest, readSnapshot } from "./catalog";

type Snapshot = NonNullable<Awaited<ReturnType<typeof readSnapshot>>>;

// Fail back to published SQL on incomplete, ambiguous or mismatched rows.
// Never populate a companion object or read a different generation here.
export const articleRows = cache(async (snapshot: Snapshot) => {
  const { cards, articles } = snapshot.data;
  if (!articles || articles.length !== cards.length) return;
  const rows = new Map(articles.map(row => [row.id, row]));
  const slugs = new Set<string>();
  if (rows.size !== articles.length) return;
  for (const { post } of cards) {
    const row = rows.get(post.id);
    if (!row || row.slug !== post.slug || slugs.has(post.slug) ||
        row.updatedAt.getTime() !== post.updatedAt.getTime()) return;
    slugs.add(post.slug);
    rows.delete(post.id);
    if (row.images.length > 1 || row.images.some(image => image.id !== row.ogAssetId)) return;
    for (const image of row.images) {
      try {
        const url = new URL(image.publicUrl);
        if (url.protocol !== "https:" || url.username || url.password || url.port ||
            url.search || url.hash || url.href !== image.publicUrl ||
            url.pathname.startsWith("/api/")) return;
      } catch {
        return;
      }
    }
  }
  return articles;
});

`;
  // The projection has no inline media inventory. Retain SQL for posts
  // requiring owned-media dimensions or visibility checks.
  const detail = "  if (!row) return;";
  assert(page.includes(detail));
  writeFileSync(file, header + page.replace(guard + "\n", "").replace(
    detail, '  if (!row || row.contentMarkdown.includes("/api/assets/posts/")) return;',
  ));
}
