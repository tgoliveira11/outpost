import { discoverySnapshot } from "./catalog-request";
import { gzipSync, gunzipSync } from "node:zlib";
import { cache, cacheSignal } from "react";
import { createHash } from "node:crypto";
import { z } from "zod";
import { readPrimary } from "./catalog-read";
import { catalogBinding, readObject, limit } from "./catalog-store";


const dated = z.object({
  id: z.string(), slug: z.string(), name: z.string(),
  createdAt: z.coerce.date(), updatedAt: z.coerce.date(),
}).strict();
const category = dated.extend({ description: z.string().nullable() });
const cover = z.object({
  id: z.string().uuid(), postId: z.string().uuid(), publicUrl: z.string(),
  altText: z.string().nullable(), width: z.number().nullable(), height: z.number().nullable(),
}).strict();
const card = z.object({
  post: z.object({
    id: z.string().uuid(), title: z.string(), slug: z.string(), excerpt: z.string().nullable(),
    publishedAt: z.coerce.date(), updatedAt: z.coerce.date(), featured: z.boolean(), pinned: z.boolean(),
    categoryId: z.string().nullable(), coverAssetId: z.string().nullable(), readingTimeMinutes: z.number().nullable(),
  }).strict(),
  tags: z.array(dated), category: category.nullable(), coverAsset: cover.nullable(),
}).strict();
export const media = z.object({
  id: z.string().uuid(), postId: z.string().uuid(), storageKey: z.string(), publicUrl: z.string(), storageProvider: z.string(),
  mimeType: z.string(), hash: z.string().nullable(),
}).strict();
export const settingKeys = [
  "baseUrl", "blogTitle", "blogDescription", "postsPerPage", "analyticsEnabled",
  "googleAnalyticsMeasurementId", "defaultSeoImage", "rssEnabled", "language",
  "locale", "authorName", "publisherName",
] as const;

export const catalogSchema = z.object({
  articles: z.array(z.object({
    id:z.string().uuid(), slug:z.string(), updatedAt:z.coerce.date(), contentMarkdown:z.string(),
    htmlDigest:z.string().regex(/^[a-f0-9]{64}$/).nullable(), canonicalUrl:z.string().nullable(),
    seoTitle:z.string().nullable(), seoDescription:z.string().nullable(), ogTitle:z.string().nullable(),
    ogDescription:z.string().nullable(), ogAssetId:z.string().uuid().nullable(),
    images:z.array(cover.omit({postId:true})).max(1),
  }).strict()).max(1000),
  cards: z.array(card).max(1000),
  tags: z.array(dated.extend({ postCount: z.number() })),
  categories: z.array(category.extend({ postCount: z.number() })),
  media: z.array(media),
  settings: z.array(z.object({key:z.enum(settingKeys),value:z.string()}).strict()),
}).strict();
const envelope = z.object({
  schema: z.literal(1), namespace: z.string().uuid(), generation: z.string().uuid(),
  state: z.literal("ready"), payload: z.string(), digest: z.string(),
}).strict();

export function digest(payload: string) {
  return createHash("sha256").update(payload).digest("hex");
}

export function encodeCatalog(raw: string) {
  if (Buffer.byteLength(raw) > limit) throw Error("Oversized catalog");
  return "gz1:" + gzipSync(raw).toString("base64");
}

export function parseSnapshot(body: string, namespace: string) {
  if (Buffer.byteLength(body) > limit) return;
  if (body.startsWith("gz1:")) {
    body = gunzipSync(Buffer.from(body.slice(4), "base64"), { maxOutputLength: limit }).toString("utf8");
  }
  const record = envelope.parse(JSON.parse(body));
  if (namespace !== record.namespace || record.digest !== digest(record.payload)) return;
  const data = catalogSchema.parse(JSON.parse(record.payload));
  if (!canUseCatalog(data)) return;
  const posts = new Map(data.cards.map(({post})=>[post.id,post]));
  if (posts.size !== data.articles.length || posts.size !== data.cards.length) return;
  for (const row of data.articles) {
    const post=posts.get(row.id);
    if (!post || row.slug!==post.slug || row.updatedAt.getTime()!==post.updatedAt.getTime()) return;
    posts.delete(row.id);
    for (const image of row.images) {
      const url=new URL(image.publicUrl);
      if (image.id!==row.ogAssetId || url.protocol!=="https:" || url.username || url.password ||
          url.search || url.hash || url.port || url.pathname.startsWith("/api/")) return;
    }
  }
  if (data.cards.some(c => c.post.publishedAt.getTime() > Date.now())) return;
  return { generation: record.generation, data };
}

export function parseCatalog(body: string, namespace: string) {
  return parseSnapshot(body, namespace)?.data;
}

// Coalesce only within the current render. Every new request checks the origin.
const loadSnapshot = cache(async (caller?: AbortSignal) => {
  if (process.env.READER_CATALOG !== "true" || process.env.READER_CATALOG_READS !== "true") return;
  const signal = caller ?? (cacheSignal() as AbortSignal | null) ?? undefined;
  try {
    signal?.throwIfAborted();
    const target = catalogBinding();
    if (!target) return;
    const body = process.env.READER_CATALOG_RETRY === "true" && target.url
      ? await readPrimary(target, signal)
      : "";
    signal?.throwIfAborted();
    const result = parseSnapshot(body, target.namespace);
    if (process.env.READER_CATALOG_METRICS === "true") {
      console.info(JSON.stringify({event:"reader.catalog", state:result ? "hit" : "fallback", bytes:Buffer.byteLength(body)}));
    }
    return result;
  } catch {
    signal?.throwIfAborted();
    if (process.env.READER_CATALOG_METRICS === "true") console.info('{"event":"reader.catalog","state":"fallback"}');
    return;
  }
});

export function readSnapshot(signal?: AbortSignal) {
  return discoverySnapshot(loadSnapshot, signal);
}

export async function readCatalog(signal?: AbortSignal) {
  return (await readSnapshot(signal))?.data;
}

// Use after PostForge schema, digest, site, generation and publication checks.
// Returning false requires the restricted live projection, never an older
// snapshot. The reader views hide object ownership and storage keys. Neither
// an HTTPS URL nor a matching asset ID proves the origin is still authorized.
export function canUseCatalog(data: z.infer<typeof catalogSchema>) {
  return (
    Array.isArray(data?.media) &&
    data.media.length === 0 &&
    Array.isArray(data.cards) &&
    data.cards.every(
      (card) => {
        if (card?.coverAsset === null) return card.post?.coverAssetId === null;
        const asset = card?.coverAsset;
        if (!asset || !asset.id || !asset.postId || asset.id !== card.post?.coverAssetId ||
            asset.postId !== card.post.id || typeof asset.publicUrl !== "string") return false;
        try {
          // Only a public reference from the restricted view. Never cache bytes.
          const url = new URL(asset.publicUrl);
          return url.protocol === "https:" && !url.username && !url.password &&
            !url.search && !url.hash && !url.port && url.href === asset.publicUrl &&
            !url.pathname.startsWith("/api/");
        } catch {
          return false;
        }
      },
    ) &&
    Array.isArray(data.settings) &&
    data.settings.every(
      (setting) =>
        typeof setting?.key === "string" &&
        (setting.key !== "defaultSeoImage" || setting.value === ""),
    )
  );
}
