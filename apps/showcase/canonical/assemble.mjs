import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

// Keep the upstream editor and resolver. Do not join settings under the
// restricted editorial identity or infer an origin from request headers.
export function configureCanonical(root) {
  const path = root + "src/modules/posts/posts.repository.ts";
  const source = readFileSync(path, "utf8")
    .replace('import { blogSettings } from "@/modules/settings/blog-settings.schema";',
      'import { origin } from "@/outpost/guides";')
    .replace(/  const \[row\] = await db\.select\(\{ post: posts, baseUrl: blogSettings\.value \}\)[\s\S]*?return row;/,
      '  const post = await findPostById(id);\n  return post ? { post, baseUrl: origin } : undefined;');
  assert.ok(source.includes("baseUrl: origin") && !source.includes("blogSettings"));
  assert.ok(readFileSync(root + "src/modules/public/blog-config.ts", "utf8").includes("baseUrl: origin"));
  writeFileSync(path, source);
}
