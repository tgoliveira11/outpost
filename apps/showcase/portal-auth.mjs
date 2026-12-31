import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Apply once to the pinned PostForge source. Fail the build on upstream drift.
export async function configureAuth(root) {
  const path = file => join(root, "src", file);
  const read = file => readFile(path(file), "utf8");
  const save = (file, body) => writeFile(path(file), body);
  async function edit(file, ...changes) {
    let body = await read(file);
    for (const [pattern, replacement] of changes) {
      const next = body.replace(pattern, replacement);
      if (next === body) throw new Error("Review PostForge portal integration in " + file);
      body = next;
    }
    await save(file, body);
  }

  // PostForge supplies the email-first form, MFA session seeding and security link.
  await configureLogout(edit);
  await configureDemandReads(edit);
  await configureJournal(edit);
  const original = await read("db/get-db.ts");
  await save("db/get-reader.ts", original.replaceAll("__postforge", "__outpostReader"));
  await edit("db/get-db.ts", [/\bDATABASE_URL\b/g, "POSTFORGE_DATABASE_URL"]);
  for (const file of ["blog-config.ts", "public-posts.repository.ts", "article-snapshot.ts", "media-index.ts"]) {
    await edit("modules/public/" + file, ['"@/db/get-db"', '"@/db/get-reader"']);
  }

  await edit("modules/redirects/redirect-index.ts", ['"@/db/get-db"', '"@/db/get-reader"']);

  // Public pages share lookup helpers with the editor. Bind just those calls
  // to the security-barrier views while preserving editorial draft reads.
  for (const [kind, lookup] of [["assets", "listAssetsByPostId"], ["redirects", "findRedirectBySourcePath"]]) {
    const file = "modules/" + kind + "/" + kind + ".repository.ts";
    const source = await read(file);
    const start = source.indexOf("export async function " + lookup + "(");
    const end = source.indexOf("\n}", start);
    if (start < 0 || end < 0) throw new Error("Review public lookup " + lookup);
    const fn = source.slice(start, end + 2);
    const publicFn = fn.replace(lookup, lookup + "Public").replace(/\bdb\b/g, "reader");
    if (!publicFn.includes("reader")) throw new Error("Missing reader binding " + lookup);
    await save(file, 'import { db as reader } from "@/db/get-reader";\n' + source + "\n" + publicFn + "\n");
  }
  await edit("modules/public/inline-media.ts", ["{ listAssetsByPostId }", "{ listAssetsByPostIdPublic as listAssetsByPostId }"]);
  await edit("app/(public)/blog/[slug]/page.tsx",
    [/const lookup = [^;]*redirectsRepo\.findRedirectBySourcePath;/,
      "const lookup = redirectsRepo.findRedirectBySourcePathPublic;"]);

  await edit("lib/auth/secure-auth.ts", ['  afterLogoutPath: "/signed-out",\n});', `  afterLogoutPath: "/",
}, {
  ...process.env,
  AUTH_RATE_LIMIT_STORE: "postgres",
  AUTH_ACCOUNT_LOCKOUT_ENABLED: "true",
  AUTH_PASSWORD_POLICY_ENFORCEMENT: "enforce",
  EMAIL_VERIFICATION_REQUIRE_BEFORE_SIGN_IN: "true",
  AUTH_ADMIN_ENABLED: "false",
  AUTH_API_KEYS_ENABLED: "false",
});`], ["  ...envConfig,", `  ...envConfig,
  webauthn: {
    ...envConfig.webauthn,
    rpId: process.env.VERCEL_ENV === "production" ? "outpost.tgoliveira11.tech" : new URL(envConfig.app.baseUrl).hostname,
    origin: process.env.VERCEL_ENV === "production" ? "https://outpost.tgoliveira11.tech" : new URL(envConfig.app.baseUrl).origin,
    originAliasPolicy: "none",
  },
  oauth: {},
  auth: { ...envConfig.auth, requireEmailVerificationBeforeSignIn: true },
  accountPolicy: {
    ...envConfig.accountPolicy,
    sendVerificationOnRegister: true,
    requireEmailVerificationBeforeSignIn: true,
    requireEmailVerificationForAccountApis: true,
  },`]);
  await edit("modules/admin/authorization.ts",
    ['import "server-only";', `import "server-only";
import { users } from "@tgoliveira/secure-auth/drizzle/schema";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";

async function currentPublisher(id: string, email?: string | null): Promise<boolean> {
  if (!isAdminEmail(email)) return false;
  const [account] = await db.select({
    email: users.email, verified: users.emailVerifiedAt, status: users.status,
  }).from(users).where(eq(users.id, id)).limit(1);
  return account?.status === "active" && !!account.verified && isAdminEmail(account.email);
}
`],
    ["!user.id || !isAdminEmail(user.email)", "!user.id || !(await currentPublisher(user.id, user.email))"],
    ["if (!isAdminEmail(user.email))", "if (!(await currentPublisher(user.id, user.email)))"]);
  await edit("modules/admin/admin-navigation.ts",
    [/^  \{ href: "\/admin\/(?:import|analytics|article-mcp)",.*\n/gm, ""]);
  await edit("app/register/page.tsx",
    [/  if \(process.env.POSTFORGE_SHOWCASE_DEPLOYMENT[\s\S]*?return <RegisterPage \/>;/,
      '  return <RegisterPage description="Use the invited publisher email. Verify your address before signing in." />;']);
  await edit("app/api/auth/register/route.ts",
    ['import { readAdminEmail }', 'import { checkMail } from "@/lib/email/server-mail";\nimport { readAdminEmail }'],
    [/  if \(process.env.POSTFORGE_SHOWCASE_DEPLOYMENT[\s\S]*?\n  }\n/, ""],
    ["  return secureAuth.routes.register.POST(request);", `  try {
    checkMail();
  } catch {
    return Response.json({ error: "Registration unavailable." }, { status: 503 });
  }
  return secureAuth.routes.register.POST(request);`]);
  await save("lib/email/email-provider-factory.ts", 'export { createEmailProvider } from "./server-mail";\n');
}

// Keep sign-out away from forms that password managers can submit automatically.
export async function configureLogout(edit) {
  await edit("components/admin/admin-sign-out-button.tsx",
    ['window.location.replace("/signed-out");', 'window.location.replace("/");']);
  await edit("lib/env/secure-auth-from-env.ts",
    ['readEnv(env, "AUTH_AFTER_LOGOUT_PATH") ?? defaults.afterLogoutPath ?? "/login"', '"/"']);
}

// Reader and editor overlays are intentionally limited to the assembled portal.
export async function configureDemandReads(edit) {
  // PostForge now guards all administrative pages before loading data.
  // buildRobotsTxt reads only baseUrl, pinned by the Outpost assembly.
  await edit("app/robots.txt/route.ts",
    ['import { getBlogConfig } from "@/modules/public/blog-config";',
     'import { productConfig } from "@/outpost/product-config";'],
    ["const config = await getBlogConfig();", "const config = productConfig;"]);

  // Default off. An explicit opt-in still respects the upstream granular controls.
  await edit("components/public/public-link.tsx",
    ['process.env.READER_LINK_PREFETCH === "off"', 'process.env.READER_LINK_PREFETCH !== "on"']);
  // No Publisher MCP routes or review state queries in this profile.
  const reviewImport = 'import { postReviewStates } from "@/app/admin/article-mcp/post-states";\n';
  await edit("app/admin/posts/page.tsx",
    [reviewImport, ""],
    ["  const reviews = await postReviewStates(posts.map(post => post.id));\n", ""],
    ["          reviews={reviews}\n", ""]);
  await edit("app/admin/posts/[id]/edit/page.tsx",
    [reviewImport, ""],
    ["assets, reviews]", "assets]"],
    ["    postReviewStates([id]),\n", ""],
    ["      review={reviews[id]}\n", ""]);
  await edit("components/public/site-nav.tsx",
    ['import Link from "next/link";', 'import Link from "./public-link";']);

  // Use PostForge's bulk relation loader without the process-wide cache.
  // Tag and category changes need not change the post's updatedAt.
  await edit("modules/public/public-posts.repository.ts",
    ['import { idlePilot } from "@/lib/showcase-idle";\n', ""],
    ['import { withReaderCache } from "./reader-cache";\n', ""],
    ["return withReaderCache(post, loadPostBundle);", "return loadPostBundle(post);"],
    [/\/\/ Group cache misses[^\n]*\nfunction hydrateList\(rows: Post\[\]\) \{[\s\S]*?\n\}/,
      `async function hydrateList(rows: Post[]): Promise<PublicPostBundle[]> {
  if (!rows.length) return [];
  const { byCategory, byAsset, byPost } = await loadRelations(rows);
  return rows.map(post => ({
    post,
    category: byCategory.get(post.categoryId ?? "") ?? null,
    coverAsset: byAsset.get(post.coverAssetId ?? "") ?? null,
    tags: byPost.get(post.id) ?? [],
  }));
}`]);
}

// Only card surfaces use this projection. Article and search loaders need full posts.
export async function configureJournal(edit) {
  const include = 'import { journalPage } from "@/outpost/journal-page";\n';
  await edit("modules/public/public-posts.service.ts",
    [/^/, include],
    ["readCatalog().then(catalog => catalog\n      ? paginate(catalog.cards, options)\n      : repo.listPublishedPostBundlesPaginated(options))",
     "journalPage(options).then(page => page ?? repo.listPublishedPostBundlesPaginated(options))"]);
  await edit("modules/public/public-posts.repository.ts",
    [/^/, include],
    [/result: await paginatePublicPosts\(where, getPublicPostOrderBy\(\), options\)/g,
     "result: await journalPage(options, where) ?? await paginatePublicPosts(where, getPublicPostOrderBy(), options)"]);
}
