import { readCatalog } from "@/modules/public/catalog";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/get-reader";
import { readHomeRecentPostsLimit } from "@/lib/env";
import { categories } from "@/modules/categories/categories.schema";
import { posts, postTags } from "@/modules/posts/posts.schema";
import { publishedPostFilter } from "@/modules/posts/posts.repository";
import { tags } from "@/modules/tags/tags.schema";
import { splitHomePosts } from "@/modules/public/public-display";
import { getPublicPostOrderBy } from "@/modules/public/public-post-order";
import type { PublicPostCard } from "@/modules/public/public-posts.repository";

// Limit posts before joining tags. One statement gives the entire journal
// a consistent snapshot, with no retained rows after an editorial change.
export async function getHomePagePosts() {
  const limit = readHomeRecentPostsLimit();
  const catalog = await readCatalog();
  if (catalog) return splitHomePosts(catalog.cards.slice(0,limit+5),limit);
  const order = getPublicPostOrderBy();
  const ids = db.select({ id: posts.id }).from(posts)
    .where(publishedPostFilter()).orderBy(...order).limit(limit + 5);
  const rows = await db.select({
    post: {
      id: posts.id, title: posts.title, slug: posts.slug, excerpt: posts.excerpt,
      publishedAt: posts.publishedAt, updatedAt: posts.updatedAt, featured: posts.featured,
      pinned: posts.pinned, categoryId: posts.categoryId, coverAssetId: posts.coverAssetId,
      readingTimeMinutes: posts.readingTimeMinutes,
    },
    category: categories, tag: tags,
  }).from(posts)
    .leftJoin(categories, eq(categories.id, posts.categoryId))
    .leftJoin(postTags, eq(postTags.postId, posts.id))
    .leftJoin(tags, eq(tags.id, postTags.tagId))
    .where(inArray(posts.id, ids)).orderBy(...order, asc(tags.name));

  const cards = new Map<string, PublicPostCard>();
  for (const { post, category, tag } of rows) {
    let card = cards.get(post.id);
    if (!card) {
      card = { post, category, tags: [], coverAsset: null };
      cards.set(post.id, card);
    }
    if (tag) card.tags.push(tag);
  }
  return splitHomePosts([...cards.values()], limit);
}
