import { publicPostPath } from "@/modules/posts/slug";
import { parsePublicHttpUrl } from "./site-origin";

export function articleCanonical(baseUrl: string, slug: string, override?: string | null) {
  const parsed = override ? parsePublicHttpUrl(override) : null;
  if (parsed) parsed.hash = "";
  const automatic = slug ? baseUrl.replace(/\/$/, "") + publicPostPath(slug) : "";
  return {
    automatic,
    effective: parsed?.href ?? automatic,
    mode: parsed ? "Custom" : override ? "Invalid override · using automatic" : "Automatic",
  };
}
