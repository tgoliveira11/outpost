import { buildLlmsFullTxt, buildLlmsTxt } from "./ai-discovery";
import { loadConfig } from "./blog-config";
import { readCatalog } from "./catalog";
import { listPublicCategories, listPublicTags, listPublishedPostsForFeed } from "./public-posts.repository";

const limit = 500;
type Catalog = NonNullable<Awaited<ReturnType<typeof readCatalog>>>;

function published(catalog: Catalog) {
  return catalog.cards.slice(0, limit).map(card => ({
    ...card, post: { ...card.post, status: "published" as const },
  }));
}

async function render(catalog: Catalog | undefined, full: boolean) {
  if (catalog) {
    const { tags, categories } = catalog;
    const cards = published(catalog);
    if (!full) {
      const config = await loadConfig({ snapshot: catalog });
      return buildLlmsTxt({ config, posts: cards, tags, categories });
    }
    // Never combine bodies from another revision with the current public index.
    const bodies = new Map(catalog.articles?.map(row => [row.id, row.contentMarkdown]));
    if (bodies.size === catalog.cards.length && bodies.size === catalog.articles?.length &&
        catalog.cards.every(card => typeof bodies.get(card.post.id) === "string")) {
      const config = await loadConfig({ snapshot: catalog });
      const posts = cards.map(card => ({
        ...card, post: { ...card.post, contentMarkdown: bodies.get(card.post.id)! },
      }));
      return buildLlmsFullTxt({ config, posts, tags, categories });
    }
  }
  // Direct reader queries prevent a second catalog attempt on the fallback path.
  const [config, posts, tags, categories] = await Promise.all([
    loadConfig({ snapshot: undefined }),
    listPublishedPostsForFeed(limit),
    listPublicTags(),
    listPublicCategories(),
  ]);
  return (full ? buildLlmsFullTxt : buildLlmsTxt)({ config, posts, tags, categories });
}

export async function discoveryResponse(full: boolean, signal: AbortSignal) {
  signal.throwIfAborted();
  const catalog = process.env.READER_DISCOVERY === "true" ? await readCatalog(signal) : undefined;
  signal.throwIfAborted();
  return new Response(await render(catalog, full), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
