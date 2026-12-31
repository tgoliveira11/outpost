import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, renameSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { pages } from "./guides.ts";

const revision = "d183de8c8340c694fa10dd7a65f59f0301b4f3d4";
const digest = "3ee990fae65d7fd0e6ca8378869aff50756a4e0bf622ab7beed17797a3949951";
const editorial = process.argv.includes("--editorial");
const portal = process.argv.includes("--portal");

if (process.argv.includes("--server-mail") && !portal) throw Error("Server mail requires the portal");
if (portal && editorial) throw Error("Choose one build profile");
const root = portal ? ".server-portal/" : editorial ? ".postforge/" : ".reader/";
if (portal && existsSync(root)) throw Error("Use a fresh Server mail build directory");
const privateRoutes = portal ? [
  "api/cron/outpost",
  "api/mcp","api/admin/article-mcp","admin/article-mcp","admin/analytics","admin/import",
  "api/analytics","api/media","api/assets","api/auth/package-health","api/auth/login/trace","(public)/mcp",
] : ["account-deleted","admin","api","check-email","forgot-password","login","register","reset-password","settings","verify-email","(public)/mcp"];
const read = name => readFileSync(root+name,"utf8");
const save = (name,body) => writeFileSync(root+name,body);
const json = name => JSON.parse(read(name));
const encode = obj => JSON.stringify(obj,null,2)+"\n";
if (portal || !existsSync(root)) {
  const url = "https://codeload.github.com/tgoliveira11/postforge/tar.gz/"+revision;
  const archive = execFileSync("curl",["-fsSL","--proto","=https","--proto-redir","=https",url],{maxBuffer: 80e6});
  if (createHash("sha256").update(archive).digest("hex") !== digest) throw Error("Untrusted PostForge archive");
  mkdirSync(root,{recursive:true});
  const omit = editorial ? [] : [...privateRoutes.map(name => "*/src/app/"+name),
    "*/src/app/(public)/*legacyPath*", ...(portal ? ["*/src/app/admin/posts/*/analytics"] : ["*/src/proxy.ts"]), "*/vercel.ts"];
  execFileSync("tar",["xzf","-","--strip-components=1","-C",root,...omit.map(pattern=>"--exclude="+pattern),
    ...(portal ? ["--exclude=*/src/lib/email","--exclude=*.test.ts","--exclude=*.test.tsx",
      ...["src","public","LICENSE",".npmrc","package.json","package-lock.json","tsconfig.json","next.config.ts","postcss.config.mjs"].map(file=>"postforge-"+revision+"/"+file)] : [])],{input: archive});
  save(".source",digest);
}
if (read(".source") !== digest) throw Error("Use a fresh build directory for a template upgrade");
const pkg=json("package.json"), lock=json("package-lock.json");
const overlay=JSON.parse(readFileSync("lock-overlay.json","utf8"));
delete pkg.overrides.uuid;
pkg.dependencies["@tgoliveira/secure-auth"]="0.16.3";
pkg.private=true;
lock.version=lock.packages[""].version=pkg.version;
lock.packages[""].dependencies=pkg.dependencies;
Object.assign(lock.packages,overlay);
if (!editorial) {
  // The Outpost reader uses filtered database views with no PostForge writer
  // role or shared catalog store. Never allow an inherited flag to switch it.
  for (const entry of readdirSync(root+"src", { recursive: true })) {
    if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue;
    const path = "src/" + entry;
    const body = read(path);
    const pinned = body.replace(/process\.env\.READER_(?:CATALOG|CATALOG_READS|ARTICLES|DISCOVERY|REDIRECT_INDEX|INLINE_MEDIA)\b/g,
      '(undefined as string | undefined)');
    if (pinned !== body) save(path, pinned);
  }
  pkg.scripts.build = "next build";
}
if (portal) {
  pkg.scripts = {build:"next build", typecheck:"tsc --noEmit", start:"next start"};
  for (const name of ["@tgoliveira/outpost","resend"]) {
    delete pkg.dependencies[name];
    for (const path of Object.keys(lock.packages))
      if (path === "node_modules/"+name || path.startsWith("node_modules/"+name+"/")) delete lock.packages[path];
  }
  mkdirSync(root+"src/lib/email",{recursive:true});
  save("src/db/schema.ts",'export * from "@tgoliveira/secure-auth/drizzle/schema";\nexport * from "./blog-schema";\n');
  save("src/lib/env.ts",read("src/lib/env.ts").replace(/export type EmailProviderName = .*;/,'export type EmailProviderName = "outpost-server";')
    .replace(/export function readResendApiKey[^}]+}/,""));
}
save("package.json",encode(pkg));
save("package-lock.json",encode(lock));
const dest="src/outpost/";
mkdirSync(root+dest,{recursive:true});
for (const file of ["Showcase.tsx","guides.ts","style.css"]) copyFileSync(file,root+dest+file);
for (const file of ["mark.svg","stack.svg"]) copyFileSync(file,root+"public/"+file);
const base="src/app/(public)/";
const pageMeta = (title,description,path) => `import { getBlogConfig } from "@/modules/public/blog-config";
import { buildPublicPageMetadata } from "@/modules/public/seo";
export async function generateMetadata(){
  return buildPublicPageMetadata(await getBlogConfig(),${encode({title,description,canonicalPath:path})});
}
`;
save(base+"page.tsx",pageMeta("Outpost · Transactional email for Node.js",
  "Compare Standalone and private Server delivery, explore project administration and local MCP tools, and browse the Outpost journal.", "/")+
  'export { Home as default } from "@/outpost/Showcase";\n');
for (const [slug,[label,title,description]] of Object.entries(pages)) {
  const route=base+slug+"/";
  mkdirSync(root+route,{recursive:true});
  save(route+"page.tsx",`import { Guide } from "@/outpost/Showcase";
${pageMeta(title,description,"/"+slug)}
export default function ${label}Page() { return <Guide slug="${slug}"/> }
`);
}
for (const path of ["src/app/layout.tsx","src/modules/public/blog-config.ts","src/lib/auth/secure-auth.ts"]) {
  save(path,read(path).replaceAll("PostForge","Outpost").replaceAll("Markdown-based blog publishing platform","Transactional email for PostgreSQL and Node.js").replace('appSlug: "postforge"','appSlug: "outpost"'));
}
// The template's console provider logs auth email contents. Disable delivery until configured.
if (!portal) save("src/lib/email/dev-email-provider.ts",`import type { EmailProvider } from "@tgoliveira/secure-auth/email";
export const devEmailProvider: EmailProvider = {
  async send() { throw new Error("Email delivery disabled"); }
};
`);
// Resolve editorial settings on the serving branch, never in the build workspace.
for (const name of ["robots.txt","llms.txt","llms-full.txt","rss.xml"]) {
  const file = "src/app/"+name+"/route.ts";
  if (!read(file).includes("export const dynamic")) save(file,read(file)+'\nexport const dynamic = "force-dynamic";\n');
}
// PostForge reads fresh rows on every request, but a shared cache can hide new posts for an hour.
const feed = "src/app/rss.xml/route.ts";
const freshFeed = read(feed).replace(/"Cache-Control": [^\n]*"public, s-maxage=3600, stale-while-revalidate=600"/,
  '"Cache-Control": "no-store"');
if (!freshFeed.includes('"Cache-Control": "no-store"')) throw Error("Review upstream feed cache");
save(feed,freshFeed);
const config = read("next.config.ts");
if (!config.includes("turbopack:")) save("next.config.ts",config.replace("const nextConfig: NextConfig = {","const nextConfig: NextConfig = {\n  turbopack: { root: process.cwd() },"));
if (!editorial) {
  for (const path of [...privateRoutes.map(name=>"src/app/"+name),"src/app/(public)/[...legacyPath]",...(portal ? [] : ["src/proxy.ts"]),"vercel.ts"]) {
    if (existsSync(root+path)) throw Error("Private route present in public build: "+path);
  }
  if (!portal) save("src/app/layout.tsx",`import "./globals.css";
import { ThemeProvider } from "@/components/theme/theme-provider";
export const dynamic = "force-dynamic";
export default function Layout({children}: {children: React.ReactNode}) {
  return <html lang="en" data-theme="light" suppressHydrationWarning><body>
    <ThemeProvider>{children}</ThemeProvider>
  </body></html>
}
`);
  save("src/components/public/post-view-tracker.tsx","export function PostViewTracker(_props: {slug: string}) { return null; }\n");
  save("src/app/(public)/layout.tsx",read("src/app/(public)/layout.tsx")
    .replace(/import \{ GoogleAnalytics [^;]+;/,"")
    .replace(/<GoogleAnalytics[\s\S]*?\/>/,""));
}
if (!editorial) {
  const ts = json("tsconfig.json");
  ts.exclude = [...new Set([...ts.exclude, "examples", "scripts"])];
  save("tsconfig.json",encode(ts));
}
if (!editorial) {
  for (const file of ["src/components/public/site-footer.tsx","src/modules/public/sitemap.ts",
    "src/themes/showcase/home.tsx","src/themes/showcase/header.tsx"]) {
    save(file,read(file).replaceAll("/mcp/postforge-publisher","/start")
      .replace("PostForge Publisher MCP","Outpost quickstart").replace(">MCP<",">Quickstart<"));
  }
}
if (!editorial) {
  const image = "src/app/opengraph-image.tsx";
  save(image, read(image)
    .replace("Published with PostForge", "Transactional outbox for Node.js")
    .replace("Markdown publishing, public discovery, and article metadata for independent blogs.",
      "Queue email in PostgreSQL. Track what happens next.")
    .replaceAll("PostForge", "Outpost"));
  const sitemap = "src/modules/public/sitemap.ts";
  const data = read(sitemap);
  if (!data.includes("Object.keys(pages)")) {
    const marker = '    { url: `${baseUrl}/start`, changeFrequency: "monthly", priority: 0.5 },';
    if (!data.includes(marker)) throw Error("Review upstream sitemap changes");
    save(sitemap,'import { pages } from "@/outpost/guides";\n'+data.replace(marker,
      '    ...Object.keys(pages).map(slug => ({ url: baseUrl + "/" + slug, changeFrequency: "monthly" as const, priority: 0.5 })),'));
  }
  save("vercel.json",encode({

    framework: "nextjs", regions: ["gru1"],
    installCommand: "npm ci --ignore-scripts", buildCommand: "npm run build && node check-routes.mjs"
  }));
  copyFileSync("check-routes.mjs",root+"check-routes.mjs");
  save("check-routes.mjs", read("check-routes.mjs")
    .replace("./guides.ts","./src/outpost/guides.ts").replace(".reader/.next/",".next/"));
  save(".vercelignore","node_modules\n.next\n.env*\n.vercel\n*.tsbuildinfo\n.git\n.github\nexamples\nshowcase/media\n");
}

if (portal) {
  const { configureAuth } = await import("./portal-auth.mjs");
  await configureAuth(root);
  // Secure Auth redirects pending OAuth sessions here after form verification.
  mkdirSync(root+"src/app/login/2fa/complete", {recursive:true});
  save("src/app/login/2fa/complete/page.tsx",
    'export { LoginTwoFactorOauthCompletePage as default } from "@tgoliveira/secure-auth/react";\n');
  mkdirSync(root+"src/app/api/auth/login/oauth-2fa-complete", {recursive:true});
  save("src/app/api/auth/login/oauth-2fa-complete/route.ts",
    'import { secureAuth } from "@/lib/auth/secure-auth";\n\nexport const POST = secureAuth.routes.loginOauth2faComplete.POST;\n');
  // Only the full portal has the separate reader connection.
  const product = "src/app/(product)/";
  mkdirSync(root+product);
  for (const file of ["product-config.ts","home-journal.ts","journal-page.ts"])
    copyFileSync(file,root+dest+file);
  const productMetadata = source => {
    const result = source
      .replace('import { getBlogConfig } from "@/modules/public/blog-config";',
        'import { productConfig } from "@/outpost/product-config";')
      .replaceAll("await getBlogConfig()", "productConfig");
    if (!result.includes("productConfig") || result.includes("getBlogConfig"))
      throw Error("Review product metadata binding");
    return result;
  };
  save(product+"layout.tsx",productMetadata(read(base+"layout.tsx")));
  for (const slug of ["", ...Object.keys(pages)]) {
    const file = (slug ? slug+"/" : "")+"page.tsx";
    mkdirSync(root+product+slug,{recursive:true});
    renameSync(root+base+file,root+product+file);
    save(product+file,productMetadata(read(product+file)));
  }
  const home = read(dest+"Showcase.tsx");
  if (!home.includes("@/modules/public/public-posts.service")) throw Error("Review Home reader");
  save(dest+"Showcase.tsx",home.replace("@/modules/public/public-posts.service","@/outpost/home-journal"));
  for (const file of ["server-mail.ts", "identity-intent.ts"])
    copyFileSync(file,root+"src/lib/email/"+file);
  save("next.config.ts", read("next.config.ts").replace("  turbopack:", "  experimental: { authInterrupts: true },\n  turbopack:"));
  save(dest+"Showcase.tsx",read(dest+"Showcase.tsx").replace("</footer>",
    '<a href="/login">Sign in</a><a href="/register">Create account</a></footer>'));
  save("check-routes.mjs", read("check-routes.mjs")
    .replace("const routes = [", "const routes = [..." + encode(JSON.parse(readFileSync("portal-routes.json","utf8"))) + ",")
    .replace('const product = "(public)"', 'const product = "(product)"')
    .replace("reader allowlist","portal allowlist"));
}

if (!editorial) {
  const settings = "src/modules/public/blog-config.ts";
  save(settings, read(settings)
    .replace(/  const publicOrigin = \[[\s\S]*?\.find\(.*?;\n/, "")
    .replace('import { parsePublicHttpUrl } from "./site-origin";', 'import { origin } from "@/outpost/guides";')
    .replace("baseUrl: publicOrigin ? new URL(publicOrigin).origin : DEFAULT_CONFIG.baseUrl,", "baseUrl: origin,")
    .replace(/    language: readSettingOrEnv.*$/m, '    language: "en",'));
  const discovery = "src/modules/public/ai-discovery.ts";
  if (!read(discovery).includes("@/outpost/guides")) {
    save(discovery, 'import { pages as guides, versions } from "@/outpost/guides";\n'+read(discovery)
      .replace('["Home", "/"],', '["Home", "/"],\n    ...Object.entries(guides).map(([slug, [label]]) => [(slug === "roadmap" ? "Outpost Server " + versions.server + " · " : slug === "agents" ? "Outpost MCP " + versions.mcp + " · " : "Outpost Standalone " + versions.standalone + " · ") + label, "/" + slug] as const),'));
  }
  const next = read("next.config.ts");
  if (!next.includes("X-Robots-Tag")) save("next.config.ts", next.replace(
    "headers: getSecurityHeaders()",
    'headers: [...getSecurityHeaders(), ...(process.env.VERCEL_ENV === "preview" ? [{key: "X-Robots-Tag", value: "noindex, nofollow"}] : [])]'
  ));
}

// Only the server-backed journal consumes the isolated reader.
if (portal) {
  const { assembleReader } = await import("./evaluations/reader/authority/assemble-reader.mjs");
  assembleReader(root);
}

// Keep Publisher MCP, asset handlers and media derivatives excluded.
if (portal) {
  const patch = readFileSync(new URL("./viewer/image.patch", import.meta.url));
  if (createHash("sha256").update(patch).digest("hex") !== "afd924efdecccb4e3e1e116c6457f871dcb4d73f2e75b4cbf5ed9a00333ba332")
    throw Error("Unexpected PostForge viewer revision");
  execFileSync("git", ["apply", "--include=src/*", "-"], {
    cwd: root, input: patch, env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: process.cwd() },
  });
  if (!read("src/themes/default/article.tsx").includes("<ArticleImageViewer"))
    throw Error("Missing article viewer");
}
