// A single statement sees a single committed snapshot. Never reuse it across requests.
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db/get-reader";
import { buildPaginatedResult } from "@/lib/pagination";
import { assets } from "@/modules/assets/assets.schema";
import { categories } from "@/modules/categories/categories.schema";
import { posts, postTags } from "@/modules/posts/posts.schema";
import { publishedPostFilter } from "@/modules/posts/posts.repository";
import { tags } from "@/modules/tags/tags.schema";
import { getPublicPostOrderBy } from "@/modules/public/public-post-order";
import type { PublicPostCard } from "@/modules/public/public-posts.repository";

export async function journalPage(options: { page: number; pageSize: number }, filter?: SQL) {
  const order = getPublicPostOrderBy();
  const offset = (options.page - 1) * options.pageSize;
  // Clamp only the SQL offset. Out-of-range requests fall back to the canonical paginator.
  const page = db.select({ id: posts.id, total: sql<number>`count(*) over()::int`.as("total") })
    .from(posts).where(and(publishedPostFilter(), filter)).orderBy(...order)
    .limit(options.pageSize).offset(Math.min(offset, 2147483647)).as("selected_posts");
  const rows = await db.select({
    total: page.total,
    post: {
      id: posts.id, title: posts.title, slug: posts.slug, excerpt: posts.excerpt,
      publishedAt: posts.publishedAt, updatedAt: posts.updatedAt, featured: posts.featured,
      pinned: posts.pinned, categoryId: posts.categoryId, coverAssetId: posts.coverAssetId,
      readingTimeMinutes: posts.readingTimeMinutes,
    },
    category: categories, tag: tags,
    coverAsset: { id: assets.id, postId: assets.postId, publicUrl: assets.publicUrl,
      altText: assets.altText, width: assets.width, height: assets.height },
  }).from(posts).innerJoin(page, eq(page.id, posts.id))
    .leftJoin(categories, eq(categories.id, posts.categoryId))
    .leftJoin(assets, and(eq(assets.id, posts.coverAssetId), eq(assets.postId, posts.id)))
    .leftJoin(postTags, eq(postTags.postId, posts.id))
    .leftJoin(tags, eq(tags.id, postTags.tagId))
    .orderBy(...order, asc(tags.name));

  if (offset && !rows.length) return null;
  const cards = new Map<string, PublicPostCard>();
  for (const { post, category, tag, coverAsset } of rows) {
    const card: PublicPostCard = cards.get(post.id) ?? { post, category, tags: [], coverAsset };
    if (tag) card.tags.push(tag);
    cards.set(post.id, card);
  }
  return buildPaginatedResult([...cards.values()], { ...options, totalItems: rows[0]?.total ?? 0 });
}
