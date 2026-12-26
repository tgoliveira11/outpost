import fs from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";

export async function probe(cwd, origin, stat, q) {
  const [{ host }] = await q.unsafe(
    "select current_setting('unix_socket_directories') host",
  );
  assert(host.startsWith(process.cwd() + "/pg-"));
  const settingsReads = () =>
    (
      fs
        .readFileSync(join(host, "log"), "utf8")
        .match(
          /^outpost_showcase_\w+:LOG: +(?:execute [^:]+:|statement:) +(?:select|with)\b.*\bblog_settings\b/gim,
        ) || []
    ).length;
  const reset = (mode) => {
    fs.writeFileSync(cwd + "/.mode", mode);
    fs.writeFileSync(cwd + "/.attempts", "");
  };
  const sitemap = process.argv[4] === "sitemap";
  for (const path of sitemap ? ["/sitemap.xml"] : ["/", "/rss.xml", "/tags/alpha"]) {
    for (const mode of [
      "recover",
      "200",
      "503",
      "403",
      "404",
      "429",
      "pending",
      "withdraw",
    ]) {
      const withdraw = mode === "withdraw" || mode === "pending";
      if (withdraw)
        await q.unsafe("update posts set status='draft' where title='Visible'");
      const latencies = [],
        counts = [];
      const start = stat(),
        before = settingsReads();
      const n = 100;
      for (let i = 0; i < n; i++) {
        reset(mode);
        const t = performance.now();
        const r = await fetch(origin + path);
        const html = await r.text();
        latencies.push(performance.now() - t);
        assert.equal(r.status, withdraw && path === "/tags/alpha" ? 404 : 200);
        assert.equal(html.includes(sitemap ? "/blog/article-1" : "Visible"), !withdraw, path + mode);
        assert(!html.includes("Draft"));
        // The product home has static branding, unlike the journal and RSS.
        if (r.ok)
          assert.equal(
            html.includes("Inline Journal QA"),
            !sitemap && path !== "/",
            path + mode,
          );
        const reads = fs.readFileSync(cwd + "/.attempts", "utf8");
        assert.match(reads, /^x+$/, "only the catalog GET is permitted");
        counts.push(reads.length);
      }
      const delta = stat().map((v, i) => v - start[i]);
      const settings = settingsReads() - before;
      latencies.sort((a, b) => a - b);
      console.log("probe", path, mode, {
        n,
        attempts: [...new Set(counts)],
        delta,
        settings,
        ms: [50, 95, 99].map(
          (p) => +latencies[Math.ceil((n * p) / 100) - 1].toFixed(2),
        ),
      });
      // The 404 path also renders (public)/not-found.tsx. Measure direct
      // pending as the control for the extra read, separately from retries.
      const missingTag = withdraw && path === "/tags/alpha";
      const retry = ["recover", "503", "withdraw"].includes(mode);
      const expected = 1 + Number(missingTag) + Number(retry);
      assert(counts.every((count) => count === expected));
      if (mode === "recover" || mode === "200") {
        assert.deepEqual(delta, [0, 0]);
        assert.equal(settings, 0);
      } else {
        assert(delta[1] > 0);
        if (path === "/") assert.equal(settings, 0);
        else assert.equal(settings, missingTag ? 2 * n : n);
      }
      if (withdraw)
        await q.unsafe(
          "update posts set status='published' where title='Visible'",
        );
    }
  }
  reset("200");
}
