// Use after PostForge schema, digest, site, generation and publication checks.
// Returning false requires the restricted live projection, never an older
// snapshot. The reader views hide object ownership and storage keys. Neither
// an HTTPS URL nor a matching asset ID proves the origin is still authorized.
export function canUseCatalog(data) {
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

// Check the companion independently at decode and before saving new rows.
// The current remark renderer supports inline and reference images via ![.
// Treat raw HTML and ambiguous markup conservatively, even inside code blocks.
// A non-null htmlDigest still requires PostForge's exact renderer digest check.
export function canUseArticles(rows) {
  return (
    Array.isArray(rows) &&
    rows.every(
      (row) =>
        row?.ogAssetId === null &&
        Array.isArray(row.images) &&
        row.images.length === 0 &&
        typeof row.contentMarkdown === "string" &&
        !row.contentMarkdown.includes("<") &&
        !row.contentMarkdown.includes("!["),
    )
  );
}
