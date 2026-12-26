import { discoveryRequest } from "@/modules/public/catalog-request";
import { readCatalog } from "@/modules/public/catalog";
import type { MetadataRoute } from "next";
import { getBlogConfig } from "@/modules/public/blog-config";
import {
  listPublicCategories,
  listPublicTags,
  listPublishedSlugs,
} from "@/modules/public/public-posts.service";
import { buildSitemapEntries } from "@/modules/public/sitemap";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return discoveryRequest(render);
}

async function render() {
  const config = await getBlogConfig();
  const catalog = process.env.READER_DISCOVERY === "true" ? await readCatalog() : undefined;
  if (catalog) return buildSitemapEntries({
    config, tags: catalog.tags, categories: catalog.categories,
    posts: catalog.cards.map(c => c.post).sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime()),
  });
  const [posts, tags, categories] = await Promise.all([
    listPublishedSlugs(),
    listPublicTags(),
    listPublicCategories(),
  ]);

  return buildSitemapEntries({
    config,
    posts,
    tags,
    categories,
  });
}
