import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

// The portal already pins its public origin. Never use request headers or
// query editorial settings to compute the editor's canonical preview.
export function configureCanonical(root) {
  const dir = root + "src/components/admin/posts/";
  const file = dir + "post-editor-form.tsx";
  let editor = readFileSync(file, "utf8");
  const replace = (from, to) => {
    assert.equal(editor.split(from).length, 2, "Review editor integration: " + from);
    editor = editor.replace(from, to);
  };
  replace("import { generateDatedSlugFromTitle }", 'import { origin } from "@/outpost/guides";\nimport { normalizeSlug, generateDatedSlugFromTitle }');
  replace("  const slugInputRef =", "  const [slug, setSlug] = useState(post.slug);\n  const slugInputRef =");
  replace("slugInputRef.current.value = generateDatedSlugFromTitle(event.target.value);",
    "slugInputRef.current.value = generateDatedSlugFromTitle(event.target.value);\n      setSlug(slugInputRef.current.value);");
  replace("function handleSlugChange(event: React.ChangeEvent<HTMLInputElement>) {",
    "function handleSlugChange(event: React.ChangeEvent<HTMLInputElement>) {\n    setSlug(event.target.value);");
  replace("event.target.value = generateDatedSlugFromTitle(titleValue);",
    "event.target.value = generateDatedSlugFromTitle(titleValue);\n        setSlug(event.target.value);");
  replace("    slugTouchedRef.current = Boolean(post.slug.trim());",
    "    setSlug(slugInputRef.current?.value ?? post.slug);\n    slugTouchedRef.current = Boolean(post.slug.trim());");
  replace("Public URL: /blog/{post.slug}", "Public URL: /blog/{normalizeSlug(slug)}");
  replace("<PostSeoCard formId={POST_EDITOR_FORM_ID} post={post} />",
    "<PostSeoCard key={post.id} formId={POST_EDITOR_FORM_ID} post={post} slug={normalizeSlug(slug)} baseUrl={origin} />");
  writeFileSync(file, editor);
  copyFileSync(new URL("./post-seo-card.tsx", import.meta.url), dir + "post-seo-card.tsx");
  copyFileSync(new URL("./canonical.ts", import.meta.url), root + "src/modules/public/canonical.ts");
}
