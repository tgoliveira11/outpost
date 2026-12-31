import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { configureSitemap } from "./sitemap.mjs";

export function configurePublicPages(root) {
  configureSitemap(root);
  copyFileSync(
    "analytics/PublicAnalytics.tsx",
    root + "src/outpost/PublicAnalytics.tsx",
  );
  for (const group of ["product", "public"]) {
    const file = root + "src/app/(" + group + ")/layout.tsx";
    const source = readFileSync(file, "utf8");
    assert(
      source.includes("{children}") && !source.includes("<GoogleAnalytics"),
    );
    writeFileSync(
      file,
      `import { cookies } from "next/headers";
import { PublicAnalytics } from "@/outpost/PublicAnalytics";
` +
        source.replace(
          "{children}",
          `{children}
      {process.env.VERCEL_ENV === "production" &&
        !(await cookies()).getAll().some(({ name }) => /^(?:__Secure-|__Host-)?(?:next-auth|authjs)\\./i.test(name)) &&
        <PublicAnalytics />}`,
        ),
    );
  }
  const file = root + "next.config.ts";
  const config = readFileSync(file, "utf8");
  const marker = 'source: "/:path*", headers:';
  assert(config.includes(marker));
  writeFileSync(
    file,
    config.replace(
      marker,
      `source: "/:private(admin|api|login|register|forgot-password|reset-password|settings|verify-email|check-email|account-deleted)/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { ${marker}`,
    ),
  );
}
