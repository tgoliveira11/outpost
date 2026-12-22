import type { BlogConfig } from "@/modules/public/blog-config";
import { origin } from "./guides";

// Only product pages use this release-owned identity. Editorial routes
// continue to resolve publication settings from the live reader.
export const productConfig: BlogConfig = {
  title: "Outpost",
  description: "Transactional email for PostgreSQL and Node.js",
  baseUrl: origin,
  language: "en",
  locale: "en_US",
  postsPerPage: 12,
  rssEnabled: true,
  analyticsEnabled: false,
  defaultSeoImage: null,
};
