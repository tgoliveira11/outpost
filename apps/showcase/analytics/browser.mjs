// Run from a disposable assembled portal with all traffic intercepted.
import assert from "node:assert/strict";
import { build } from "esbuild";
const { chromium } = await import(process.env.PF_PLAYWRIGHT || "playwright");
const site = "https://outpost.tgoliveira11.tech";
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
import {useSyncExternalStore} from 'react';window.useSyncExternalStore=useSyncExternalStore;
import {createRoot} from "react-dom/client";
import {PublicAnalytics} from "./src/outpost/PublicAnalytics";
createRoot(document.body).render(<PublicAnalytics/>);`,
  },
  bundle: true,
  write: false,
  jsx: "automatic",
  plugins: [
    {
      name: "session",
      setup(b) {
        b.onResolve({ filter: /^next(-auth)?\// }, ({ path }) => ({
          path,
          namespace: "fixture",
        }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents:
            ' export function useSearchParams(){return new URLSearchParams(window.useSyncExternalStore(cb=>{addEventListener("popstate",cb);return ()=>removeEventListener("popstate",cb)},()=>location.search))}; export const useSession=()=>({status:window.statusForTest||"unauthenticated"});export const usePathname=()=>location.pathname',
        }));
      },
    },
  ],
});
const browser = await chromium.launch();
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(4000);
  const tags = [],
    other = [];
  await p.route("**/*", (r) => {
    const req = r.request(),
      url = req.url();
    if (req.isNavigationRequest())
      return r.fulfill({ contentType: "text/html", body: "<body></body>" });
    if (url === "https://www.googletagmanager.com/gtag/js?id=G-ZJVB0EWTB4") {
      tags.push(req.headers().referer ?? "");
      return r.fulfill({
        contentType: "application/javascript",
        body: "window.testLoaded=true",
      });
    }
    other.push(new URL(url).hostname);
    return r.abort();
  });
  async function visit(url, mode) {
    await p.goto(url, { referer: site + "/reset-password?token=private" });
    await p.evaluate((m) => {
      if (m === "authenticated") window.statusForTest = m;
      if (m === "gpc")
        Object.defineProperty(navigator, "globalPrivacyControl", {
          value: true,
        });
      if (m === "dnt")
        Object.defineProperty(navigator, "doNotTrack", { value: "1" });
    }, mode);
    await p.addScriptTag({ content: bundle.outputFiles[0].text });
    await p.waitForTimeout(150);
  }
  await visit(site + "/");
  await p.locator("summary").click();
  assert.equal(tags.length, 0);
  await p.getByText("Allow analytics").click();
  await p.waitForFunction(() => !!document.querySelector("iframe"));
  const f = p.frames()[1];
  await f.waitForFunction(() => window.testLoaded);
  assert.deepEqual(tags, [""]);
  const data = await f.evaluate(() =>
    window.dataLayer.map((x) => Array.from(x)),
  );
  assert.equal(
    data.filter((a) => a[0] === "event" && a[1] === "page_view").length,
    1,
  );
  assert(!JSON.stringify(data).includes("private"));
  assert.equal(data.at(-1)[2].page_location, site + "/");
  assert(
    await f.evaluate(() => {
      try {
        return !parent.document;
      } catch {
        return true;
      }
    }),
  );
  await p.getByText("Decline analytics").click();
  assert.equal(await p.locator("iframe").count(), 0);
  await visit(site + "/blog");
  assert.equal(tags.length, 1);
  await p.locator("summary").click();
  await p.getByText("Allow analytics").click();
  await p.waitForTimeout(200);
  await p.evaluate(() => {
    history.pushState(null, "", "?code=private");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await p.waitForFunction(() => !document.querySelector("iframe"));
  for (const path of [
    "/login",
    "/admin",
    "/agents",
    "/search",
    "/api/auth",
    "/blog/private",
    "/?code=test",
    "/#private",
  ])
    await visit(site + path);
  for (const mode of ["authenticated", "gpc", "dnt"])
    await visit(site + "/", mode);
  await visit("https://preview.example.org/");
  assert.deepEqual(tags, ["", ""]);
  assert.deepEqual(other, []);
  console.log(
    "PASS opt-in, withdrawal, isolation, sanitized view and exclusions",
  );
} finally {
  await browser.close();
}
