import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { pages } from "./guides.ts";

const revision = "0c780d94c08211231dc2d7dbb0789ec518a82c20";
const digest = "b6de7c9fab6349120455aeaab66edbc2c282f31a3837e8d6601e2a4138b3a631";
const editorial = process.argv.includes("--editorial");
const root = editorial ? ".postforge/" : ".reader/";
const privateRoutes = ["account-deleted","admin","api","check-email","forgot-password","login","register","reset-password","settings","verify-email","(public)/mcp"];
const read = name => readFileSync(root+name,"utf8");
const save = (name,body) => writeFileSync(root+name,body);
const json = name => JSON.parse(read(name));
const encode = obj => JSON.stringify(obj,null,2)+"\n";
if (!existsSync(root)) {
  const url = "https://codeload.github.com/tgoliveira11/postforge/tar.gz/"+revision;
  const archive = execFileSync("curl",["-fsSL","--proto","=https","--proto-redir","=https",url],{maxBuffer: 80e6});
  if (createHash("sha256").update(archive).digest("hex") !== digest) throw Error("Untrusted PostForge archive");
  mkdirSync(root);
  const omit = editorial ? [] : [...privateRoutes.map(name => "*/src/app/"+name),
    "*/src/app/(public)/*legacyPath*", "*/src/proxy.ts", "*/vercel.ts"];
  execFileSync("tar",["xzf","-","--strip-components=1","-C",root,...omit.map(pattern=>"--exclude="+pattern)],{input: archive});
  save(".source",digest);
}
if (read(".source") !== digest) throw Error("Use a fresh build directory for a template upgrade");
const pkg=json("package.json"), lock=json("package-lock.json");
const overlay=JSON.parse(readFileSync("lock-overlay.json","utf8"));
delete pkg.overrides.uuid;
pkg.dependencies["@tgoliveira/secure-auth"]="0.15.0";
pkg.private=true;
lock.version=lock.packages[""].version=pkg.version;
lock.packages[""].dependencies=pkg.dependencies;
Object.assign(lock.packages,overlay);
save("package.json",encode(pkg));
save("package-lock.json",encode(lock));
const dest="src/outpost/";
mkdirSync(root+dest,{recursive:true});
for (const file of ["Showcase.tsx","guides.ts","style.css"]) copyFileSync(file,root+dest+file);
for (const file of ["mark.svg","stack.svg"]) copyFileSync(file,root+"public/"+file);
const base="src/app/(public)/";
save(base+"page.tsx",'export { Home as default } from "@/outpost/Showcase";\n');
for (const [slug,[label,title,description]] of Object.entries(pages)) {
  const route=base+slug+"/";
  mkdirSync(root+route,{recursive:true});
  save(route+"page.tsx",`import { Guide } from "@/outpost/Showcase";
export const metadata = ${encode({title:title+" · Outpost",description,alternates:{canonical:"/"+slug}})};
export default function ${label}Page() { return <Guide slug="${slug}"/> }
`);
}
for (const path of ["src/app/layout.tsx","src/modules/public/blog-config.ts","src/lib/auth/secure-auth.ts"]) {
  save(path,read(path).replaceAll("PostForge","Outpost").replaceAll("Markdown-based blog publishing platform","Transactional email for PostgreSQL and Node.js").replace('appSlug: "postforge"','appSlug: "outpost"'));
}
// The template's console provider logs auth email contents. Disable delivery until configured.
save("src/lib/email/dev-email-provider.ts",`import type { EmailProvider } from "@tgoliveira/secure-auth/email";
export const devEmailProvider: EmailProvider = {
  async send() { throw new Error("Email delivery disabled"); }
};
`);
// Resolve editorial settings on the serving branch, never in the build workspace.
for (const name of ["robots.txt","llms.txt","llms-full.txt","rss.xml"]) {
  const file = "src/app/"+name+"/route.ts";
  if (!read(file).includes("export const dynamic")) save(file,read(file)+'\nexport const dynamic = "force-dynamic";\n');
}
const config = read("next.config.ts");
if (!config.includes("turbopack:")) save("next.config.ts",config.replace("const nextConfig: NextConfig = {","const nextConfig: NextConfig = {\n  turbopack: { root: process.cwd() },"));
if (!editorial) {
  for (const path of [...privateRoutes.map(name=>"src/app/"+name),"src/app/(public)/[...legacyPath]","src/proxy.ts","vercel.ts"]) {
    if (existsSync(root+path)) throw Error("Private route present in public build: "+path);
  }
  save("src/app/layout.tsx",`import "./globals.css";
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
  ts.exclude = [...new Set([...ts.exclude, "examples"])];
  save("tsconfig.json",encode(ts));
}
if (!editorial) {
  for (const file of ["src/components/public/site-footer.tsx","src/modules/public/sitemap.ts",
    "src/themes/showcase/home.tsx","src/themes/showcase/header.tsx"]) {
    save(file,read(file).replaceAll("/mcp/postforge-publisher","/start")
      .replace("PostForge Publisher MCP","Outpost quickstart").replace(">MCP<",">Quickstart<"));
  }
}
