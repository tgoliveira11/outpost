import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Apply once to the pinned PostForge source. Fail the build on upstream drift.
export async function configureAuth(root, central = false) {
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

  const original = await read("db/get-db.ts");
  await save("db/get-reader.ts", original.replaceAll("__postforge", "__outpostReader"));
  await edit("db/get-db.ts", [/\bDATABASE_URL\b/g, "POSTFORGE_DATABASE_URL"]);
  for (const file of ["blog-config.ts", "public-posts.repository.ts"]) {
    await edit("modules/public/" + file, ['"@/db/get-db"', '"@/db/get-reader"']);
  }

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
  for (const route of ["blog/[slug]", "[...legacyPath]"]) {
    const file = "app/(public)/" + route + "/page.tsx";
    if (route === "[...legacyPath]" && !(await read(file).catch(e => {
      if (e.code !== "ENOENT") throw e;
      return null;
    }))) continue;
    await edit(file, ["redirectsRepo.findRedirectBySourcePath(", "redirectsRepo.findRedirectBySourcePathPublic("]);
  }

  await edit("lib/auth/secure-auth.ts", ['  afterLoginPath: "/admin",\n});', `  afterLoginPath: "/admin",
}, {
  ...process.env,
  AUTH_RATE_LIMIT_STORE: "postgres",
  AUTH_ACCOUNT_LOCKOUT_ENABLED: "true",
  AUTH_PASSWORD_POLICY_ENFORCEMENT: "enforce",
  EMAIL_VERIFICATION_REQUIRE_BEFORE_SIGN_IN: "true",
  AUTH_ADMIN_ENABLED: "false",
  AUTH_API_KEYS_ENABLED: "false",
});`], ["  ...envConfig,", `  ...envConfig,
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
    ['import { readAdminEmail }', 'import { getOutpost } from "@/lib/email/outpost";\nimport { readEnv, readAdminEmail }'],
    [/  if \(process.env.POSTFORGE_SHOWCASE_DEPLOYMENT[\s\S]*?\n  }\n/, ""],
    ["  return secureAuth.routes.register.POST(request);", `  try {
    if (readEnv("EMAIL_PROVIDER") !== "outpost") throw new Error("Mail unavailable");
    getOutpost(); // Validate sender, provider and encryption before creating the account.
  } catch {
    return Response.json({ error: "Registration unavailable." }, { status: 503 });
  }
  return secureAuth.routes.register.POST(request);`]);
  await edit("lib/email/email-provider-factory.ts",
    ['import { devEmailProvider } from "@/lib/email/dev-email-provider";', ""],
    [/import \{ createResendEmailProvider \}[\s\S]*?from "@\/lib\/env";/,
      'import { readEmailProvider, type EmailProviderName } from "@/lib/env";'],
    [/  const name = providerName[\s\S]*$/, `  return (providerName ?? readEmailProvider()) === "outpost"
    ? createOutpostEmailProvider()
    : { async send() { throw new Error("Portal mail disabled"); } };
}
`]);
  await edit("lib/email/outpost-email-provider.ts",
    ['process.env.POSTFORGE_SHOWCASE_DEPLOYMENT === "1" && process.env.VERCEL_ENV === "production"', 'process.env.EMAIL_PROVIDER === "outpost"']);
  if (central) {
    await edit("app/api/auth/register/route.ts",
      ['import { getOutpost } from "@/lib/email/outpost";', 'import { checkMail } from "@/lib/email/server-mail";'],
      ["readEnv, readAdminEmail", "readAdminEmail"],
      [/    if \(readEnv\("EMAIL_PROVIDER"\)[^\n]+\n    getOutpost\(\);[^\n]+/, "    checkMail();"]);
    await save("lib/email/email-provider-factory.ts", 'export { createEmailProvider } from "./server-mail";\n');
    return;
  }
  await edit("app/api/cron/outpost/route.ts",
    [/^  if \(readEnv\("POSTFORGE_SHOWCASE_DEPLOYMENT"\).*\n/m, ""]);
}
