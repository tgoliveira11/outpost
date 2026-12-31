import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { configureSitemap } from "./sitemap.mjs";

export function configurePublicPages(root) {
  configureSitemap(root);
  const script = readFileSync("analytics/frame.js", "utf8");
  const digest = createHash("sha256").update(script).digest("base64");
  writeFileSync(root + "public/public-measurement.html", `<!doctype html>
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}' https://www.googletagmanager.com; connect-src https://www.google-analytics.com https://region1.google-analytics.com; img-src https://www.google-analytics.com; base-uri 'none'; form-action 'none'">
<script>${script}</script>`);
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
