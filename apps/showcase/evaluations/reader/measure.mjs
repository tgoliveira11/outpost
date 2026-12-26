import {rehearse} from "./guards.mjs";
import { fixture } from "./fixture.mjs";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const root = process.cwd();
const requirePortal = createRequire(resolve(root, "portal/package.json"));
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const postgres = requirePortal("postgres");
const retry = process.argv[3] === "retry";
const candidate = process.argv[2] === "candidate";
assert(
  ["baseline", "candidate"].includes(process.argv[2]) && !process.env.VERCEL,
);
assert(!fs.existsSync(root + "/portal/.fixture-en") || candidate);

import { randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import fs from "node:fs";
assert(process.env.PG_BIN);
assert(!fs.readdirSync(root + "/portal").some((f) => f.startsWith(".env")));
assert(/^[a-zA-Z0-9_./-]+$/.test(root));
const dir = fs.mkdtempSync(root + "/pg-"),
  bin = process.env.PG_BIN + "/";
const run = (name, ...args) =>
  execFileSync(bin + name, args, { stdio: "ignore" });
run(
  "initdb",
  "-D",
  dir,
  "-U",
  "postgres",
  "-A",
  "trust",
  "--no-locale",
  "-E",
  "UTF8",
);
run(
  "pg_ctl",
  "-D",
  dir,
  "-l",
  dir + "/log",
  "-o",
  "-k " +
    dir +
    " -p 54991 -h '' -c log_connections=on -c log_statement=all -c log_line_prefix=%u: ",
  "start",
);
const db = (database) =>
  postgres({
    onnotice: () => {},
    host: dir,
    port: 54991,
    user: "postgres",
    database,
    max: 1,
  });
let app, browser, peer;
try {
  const init = db("postgres");
  await init.unsafe("create database outpost_showcase");
  await init.end();
  const q = db("outpost_showcase");
  await q.unsafe(
    fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8"),
  );
  await q.unsafe(
    fs.readFileSync(new URL("../../db/reader.sql", import.meta.url), "utf8"),
  );
  await q.unsafe(
    "insert into redirects values(gen_random_uuid(),'/blog/old','/blog/article-1',301,now(),now())",
  );
  const sample = fixture(root + "/portal", q);
  if (candidate) await sample.rebuild();
  browser = await chromium.launch({ headless: true });
  for (const cwd of [root + "/portal"]) {
    const origin = "http://127.0.0.1:4398",
      email = "admin@example.invalid";
    const launch = (port) =>
      spawn(
        "./node_modules/.bin/next",
        ["start", "-H", "127.0.0.1", "-p", port],
        {
          cwd,
          env: {
            ...(retry ? {
              NODE_OPTIONS:"--require="+new URL("./retry-fetch.cjs",import.meta.url).pathname,
              READER_DISCOVERY:"true",READER_CATALOG:"true",READER_CATALOG_READS:"true",READER_CATALOG_RETRY:"true",
              READER_CATALOG_STORE:"private",READER_CATALOG_ORIGIN:"https://fixture.private.blob.vercel-storage.com",
              READER_CATALOG_NAMESPACE:"41835706-7191-45d3-9272-47c182829b07",
              ...(process.argv.includes("oidc") ? {
                OP_PROXY_TEST:process.argv.includes("proxy")?"true":"false", READER_CATALOG_AUTH:"oidc", READER_BLOB_STORE_ID:"store_fixture",
                VERCEL_OIDC_TOKEN:"synthetic-only", VERCEL_ENV:"production",
              } : {READER_CATALOG_TOKEN:"synthetic-only"}),
            } : {}),
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            PGHOST: dir,
            PGPORT: "54991",
            PGUSER: "outpost_showcase_app",
            DATABASE_URL: "postgres:///outpost_showcase",
            POSTFORGE_DATABASE_URL: "postgres:///outpost_showcase",
            NEXTAUTH_URL: origin,
            APP_BASE_URL: origin,
            ADMIN_EMAIL: email,
            NEXTAUTH_SECRET: randomBytes(32).toString("hex"),
            TWO_FACTOR_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
            NEXT_TELEMETRY_DISABLED: "1",
            POSTFORGE_THEME: "showcase",
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
    app = launch("4398");
    if (candidate) {
      peer = launch("4397");
      peer.stderr.resume();
      peer.stdout.resume();
    }
    app.stderr.resume();
    app.stdout.resume();
    await wait(1800);
    assert.equal(app.exitCode, null);
    const stat = () => {
      const log = fs.readFileSync(dir + "/log", "utf8");
      return [
        (log.match(/connection authorized: user=outpost_showcase/g) || [])
          .length,
        (
          log.match(
            /outpost_showcase_\w+:LOG: +(?:execute [^:]+:|statement:) +(?:select|with)\b/gi,
          ) || []
        ).length,
      ];
    };
    async function measure(label, fn) {
      const start = performance.now(),
        a = stat(),
        result = await fn(),
        b = stat();
      if (candidate && !exceptions.some((path) => label.endsWith(path)))
        assert.deepEqual(a, b, label);
      if (["browser", "navigate"].includes(label)) assert.equal(result, true);
      if (label === "forgot-browser") assert.equal(result, 1);
      console.log(
        label,
        Math.round(performance.now() - start),
        result,
        b.map((v, i) => v - a[i]).join("/"),
      );
    }
    if (retry) await (await import("./retry.mjs")).probe(cwd,origin,stat,q);
    const exceptions = [
      "/blog/old",
      "/blog/missing",
      "/tags/missing",
      "/search?q=Visible",
    ];
    for (const path of retry ? ["/", "/rss.xml", "/tags/alpha", "/blog"] : [
      "/start",
      "/forgot-password",
      "/login",
      "/admin",
      "/api/auth/session",
      "/",
      "/blog",
      "/tags/alpha",
      "/categories/news",
      "/rss.xml",
      "/sitemap.xml",
      "/search",
      "/tags",
      "/categories",
      "/blog/article-1",
      "/tags/missing",
      "/blog/missing",
      "/blog/old",
      "/missing",
      "/search?q=Visible",
    ]) {
      for (const method of ["GET", "HEAD"])
        await measure(method + path, async () => {
          const r = await fetch(origin + path, { method, redirect: "manual" });
          const t = await r.text();
          if (
            method === "GET" &&
            ["/blog", "/blog/article-1", "/admin", "/login"].includes(path)
          ) {
            console.log(
              "policy",
              path,
              r.headers.has("content-security-policy"),
              r.headers.has("set-cookie"),
              r.headers.get("cache-control"),
              r.headers.get("x-content-type-options"),
            );
            assert.equal(r.headers.get("x-content-type-options"), "nosniff");
            if (path.startsWith("/blog")) {
              assert.match(t, /rel="canonical"/);
              assert.doesNotMatch(
                t,
                /googletagmanager\.com|google-analytics\.com/,
              );
              assert.match(
                r.headers.get("cache-control") ?? "",
                /no-store|private/,
              );
            }
          }
          const expected = path.endsWith("/missing")
            ? 404
            : path === "/admin"
              ? 307
              : path === "/blog/old"
                ? 308
                : path === "/api/auth/session" && method === "HEAD"
                  ? 400
                  : 200;
          assert.equal(r.status, expected, path);
          if (path === "/blog/old")
            assert.equal(
              new URL(r.headers.get("location"), origin).pathname,
              "/blog/article-1",
            );
          if (
            method === "GET" &&
            [
              "/",
              "/blog",
              "/blog/article-1",
              "/tags/alpha",
              "/categories/news",
              "/rss.xml",
              "/search",
              "/search?q=Visible",
            ].includes(path)
          )
            assert(t.includes("Visible"), path);
          assert(!t.includes("Draft") && !t.includes("Later"), path);
          return [
            r.status,
            t.includes("Visible"),
            t.includes("Draft"),
            t.includes("Later"),
          ];
        });
    }
    await measure("prefetch", async () => {
      const r = await fetch(origin + "/blog", {
        headers: { RSC: "1", "Next-Router-Prefetch": "1" },
      });
      await r.text();
      return r.status;
    });
    const p = await browser.newPage();
    await p.route("**/*", (r) =>
      r
        .request()
        .url()
        .startsWith(origin + "/")
        ? r.continue()
        : r.abort(),
    );
    await measure("browser", async () => {
      await p.goto(origin + "/blog");
      await p.waitForTimeout(1500);
      return p
        .locator("body")
        .innerText()
        .then((t) => t.includes("Visible"));
    });
    await measure("idle", async () => p.waitForTimeout(1200));
    await measure("navigate", async () => {
      await p.goto(origin + "/tags/alpha");
      await p.waitForTimeout(800);
      return p
        .locator("body")
        .innerText()
        .then((t) => t.includes("Visible"));
    });
    await measure("forgot-browser", async () => {
      await p.goto(origin + "/forgot-password");
      await p.waitForTimeout(800);
      return p.locator("input[type=email]").count();
    });
    await p.close();
    await wait(100);
    await measure("warm", async () => {
      const r = await fetch(origin + "/blog");
      return r.status;
    });
    if (candidate && !retry) await sample.check(origin, stat, "http://127.0.0.1:4397");
    app.kill();
    await wait(500);
  }
  if (candidate) await rehearse(q);
  await q.end();
} finally {
  peer?.kill();
  app?.kill();
  await browser?.close();
  run("pg_ctl", "-D", dir, "-m", "fast", "stop");
}
