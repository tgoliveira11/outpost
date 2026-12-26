// Apply only to a disposable assembled portal. Never imported by assemble.mjs.
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { resolve, relative } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const root = realpathSync(process.argv[2]);
const contract = process.argv[3];
assert(
  !process.env.VERCEL &&
    relative(realpathSync(tmpdir()), root).match(/^[^.][^/]+\/portal$/),
);
function edit(file, ...pairs) {
  const path = realpathSync(resolve(root, "src", file));
  assert(path.startsWith(root + "/src/"));
  let body = readFileSync(path, "utf8");
  for (const [from, to] of pairs) {
    const next = body.replace(from, to);
    assert.notEqual(next, body, file);
    body = next;
  }
  writeFileSync(path, body);
}
const pub = "modules/public/";
const flag = /\(undefined as string \| undefined\)/g;
const enabled = '(process.env.VERCEL ? undefined : "true")';
// File-only origin. No Blob token or remote read path for these fixtures.
edit(pub + "catalog-store.ts", [
  /export function catalogBinding\(\) \{[\s\S]*?\n\}/,
  `export function catalogBinding() {
  if (process.env.VERCEL || process.env.APP_BASE_URL !== "http://127.0.0.1:4398" ||
      process.env.DATABASE_URL !== "postgres:///outpost_showcase" ||
      process.env.POSTFORGE_THEME !== "showcase") return;
  const namespace = "41835706-7191-45d3-9272-47c182829b07";
  return {namespace, file:join(process.cwd(),".fixture-en"),url:""};
}`,
]);
edit(
  pub + "catalog.ts",
  [flag, enabled],
  [
    "    const { body } = await readObject(target);",
    `    const fence = () => readObject({...target,file:target.file+".generation"}).then(r=>r.body);
    const before = await fence();
    const { body } = await readObject(target);`,
  ],
  [
    "    return result;",
    "    return result && result.generation === before && before === await fence() ? result : undefined;",
  ],
);
for (const f of [
  pub + "blog-config.ts",
  pub + "article-snapshot.ts",
  "app/sitemap.ts",
])
  edit(f, [flag, enabled]);
edit(
  "outpost/home-journal.ts",
  [/^/, 'import { readCatalog } from "@/modules/public/catalog";\n'],
  [
    "  const order =",
    `  const catalog = await readCatalog();
  if (catalog) return splitHomePosts(catalog.cards.slice(0,limit+5),limit);
  const order =`,
  ],
);
edit(pub + "public-posts.service.ts", [
  "journalPage(options).then(page => page ?? repo.listPublishedPostBundlesPaginated(options))",
  "readCatalog().then(async catalog => catalog ? paginate(catalog.cards, options) : await journalPage(options) ?? repo.listPublishedPostBundlesPaginated(options))",
]);
edit(
  "app/rss.xml/route.ts",
  [/^/, 'import { readCatalog } from "@/modules/public/catalog";\n'],
  [
    /  const page = await journalPage[\s\S]*?page!.items.map/,
    `  const cards = (await readCatalog())?.cards.slice(0,50) ??
    (await journalPage({page:1,pageSize:50}))!.items;
  const bundles = cards.map`,
  ],
);
const source = readFileSync(contract, "utf8");
assert(source.includes("lookupPublished"));
if (process.argv[4] === "integrated") {
  assert.equal(
    readFileSync(resolve(root, "src", pub, "reader-contract.ts"), "utf8"),
    source,
  );
  assert(
    readFileSync(
      resolve(root, "src/app/(public)/blog/[slug]/page.tsx"),
      "utf8",
    ).includes("lookupPublished(slug)"),
  );
} else {
  writeFileSync(resolve(root, "src", pub, "reader-contract.ts"), source, {
    flag: "wx",
  });
  edit(
    "app/(public)/blog/[slug]/page.tsx",
    [
      /^/,
      'import { lookupPublished } from "@/modules/public/reader-contract";\n',
    ],
    [
      /const bundle = projected\?\.bundle \?\? await getPublishedPostBundleBySlug\(slug\);/g,
      'const bundle = projected?.bundle ?? ((await lookupPublished(slug)).state === "absent" ? null : await getPublishedPostBundleBySlug(slug));',
    ],
  );
}

// Keep the restricted frontend pool incapable of opening a publisher connection.
edit("db/get-reader.ts", [
  /export function publisherDb\(\) \{[\s\S]*?\n\}/,
  'export function publisherDb(): never { throw Error("Reader cannot publish") }',
]);
writeFileSync(
  resolve(root, "src/db/projection-writer.ts"),
  readFileSync(new URL("./writer.ts", import.meta.url)),
  { flag: "wx" },
);
edit(
  "db/get-db.ts",
  [/^/, 'import { projectionWriter } from "./projection-writer";\n'],
  [
    "const url = process.env.READER_WRITER_URL;",
    "const url = projectionWriter(process.env);",
  ],
  [
    "publisherClient = createPostgresClient(url);",
    'publisherClient = postgres(url,{ssl:"verify-full",max:1,connect_timeout:5});',
  ],
);

// Exercise the writer cutover only in the disposable portal. Do not let a
// missing guard, missing binding or disabled redirect index bypass the fence.
edit("modules/redirects/redirects.repository.ts", [
  /await guardedRedirects\(\) \? await catalogWrite\(write\) : await write\(db\)/g,
  "await catalogWrite(write)",
]);
edit(pub + "catalog-writer.ts",
  ["if ((undefined as string | undefined) !== \"true\") return db.transaction(write);",
   'if (process.env.VERCEL) throw Error("Offline rehearsal only");'],
  ["(undefined as string | undefined) === \"true\" ? catalogTransaction(write) : write(db)", "catalogTransaction(write)"],
  ["'public.blog_settings'::regclass)", "'public.blog_settings'::regclass,'public.redirects'::regclass)"],
  ["guard.n !== 6", "guard.n !== 7"],
  ["    const fence = await replaceObject(target,", `    if (!target.file) throw Error("Local fixture required");
    await replaceObject({...target,file:target.file+".generation"}, "blocked");
    const fence = await replaceObject(target,`],
  ["        return true;", `        await replaceObject({...target,file:target.file+".generation"}, generation);
        return true;`],
);

// Route handlers lack the React render cache. Read settings and cards from
// one generation and share the authoritative fallback decision.
edit(pub + "blog-config.ts", [
  "async function loadConfig(): Promise<BlogConfig> {\n  const projected =",
  "export async function loadConfig(source?: { snapshot: Awaited<ReturnType<typeof import('./catalog').readCatalog>> }): Promise<BlogConfig> {\n  const projected = source ? source.snapshot :",
]);
edit("app/rss.xml/route.ts",
  ["import { getBlogConfig }", "import { getBlogConfig, loadConfig }"],
  ["async function GET() {\n  const config = await getBlogConfig();",
   "async function GET() {\n  const snapshot = await readCatalog();\n  const config = await loadConfig({snapshot});"],
  ["(await readCatalog())?.cards", "snapshot?.cards"],
);
