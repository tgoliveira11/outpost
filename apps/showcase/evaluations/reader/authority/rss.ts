import { readCatalog } from "@/modules/public/catalog";
import { journalPage } from "@/outpost/journal-page";
import { idlePilot } from "@/lib/showcase-idle";
import { NextResponse } from "next/server";
import { getBlogConfig, loadConfig } from "@/modules/public/blog-config";
import { buildRssXml } from "@/modules/public/rss";

export async function HEAD() {
  const config = await getBlogConfig();
  return new NextResponse(null, {
    status: config.rssEnabled ? 200 : 404,
    headers: {
      "Content-Type": config.rssEnabled ? "application/rss+xml; charset=utf-8" : "text/plain;charset=UTF-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function GET() {
  const snapshot = await readCatalog();
  const config = await loadConfig({snapshot});

  if (!config.rssEnabled) {
    return new NextResponse("RSS feed disabled", { status: 404 });
  }

  const cards = snapshot?.cards.slice(0,50) ??
    (await journalPage({page:1,pageSize:50}))!.items;
  const bundles = cards.map(card => ({
    ...card, post: { ...card.post, status: "published" as const },
  }));
  const xml = buildRssXml(config, bundles);

  return new NextResponse(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export const dynamic = "force-dynamic";
