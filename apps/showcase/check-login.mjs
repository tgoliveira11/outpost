// Offline only. Simulate the Next.js shell and session around the installed UI.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".server-portal");
const read = path => readFileSync(resolve(root, path), "utf8");
const require = createRequire(resolve(root, "package.json"));
const name = "@tgoliveira/secure-auth";
assert.equal(JSON.parse(read("package.json")).dependencies[name], "0.16.1");
const locked = JSON.parse(read("package-lock.json")).packages["node_modules/" + name];
assert.equal(locked.version, "0.16.1");
assert.equal(locked.integrity, JSON.parse(readFileSync(new URL("./lock-overlay.json", import.meta.url)))["node_modules/" + name].integrity);
assert.equal(JSON.parse(read("node_modules/" + name + "/package.json")).version, locked.version);
assert.match(read("src/app/login/page.tsx"), /twoStep autoSubmitSavedLogin initialPasswordStep=\{params.step === "password"\}/);
assert.match(read("src/app/login/2fa/page.tsx"), /getLoginTwoFactorInitialUsernameEmail\(/);
assert.match(read("src/app/layout.tsx"), /session.twoFactorPending === true/);
assert.match(read("src/components/providers.tsx"), /SessionProvider session=\{initialSession\}/);
assert.match(read("src/lib/auth/secure-auth.ts"), /oauth: \{\}/);
for (const path of ["start-form","verify-2fa-form"]) {
  assert.ok(read("next.config.ts").includes("/api/auth/login/" + path));
}

const { createElement: h } = require("react");
const { SessionProvider } = require("next-auth/react");
const { LoginPage, LoginTwoFactorPage } = require("@tgoliveira/secure-auth/react");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime.js");
const { SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime.js");
const { renderToStaticMarkup } = require("react-dom/server");
const { load } = require("cheerio");

function form(query, session = null) {
  const params = new URLSearchParams(query);
  const page = params.has("mode")
    ? h(LoginTwoFactorPage, { initialUsernameEmail: session ? undefined : "owner@example.invalid" })
    : h(LoginPage, { twoStep: true, autoSubmitSavedLogin: true, initialPasswordStep: params.get("step") === "password" });
  return load(renderToStaticMarkup(h(AppRouterContext.Provider, { value: {} },
    h(SearchParamsContext.Provider, { value: params }, h(SessionProvider, { session }, page)))));
}

assert.match(form("")("body").text(), /passkey/i);
assert.equal(form("step=password")('input[autocomplete="current-password"]').length, 1);
for (const $ of [form("mode=credentials"), form("mode=oauth", { twoFactorPending: true })]) {
  assert.equal($('input[autocomplete="one-time-code"]').length, 1);
  assert.match($("body").text(), /backup/i);
}
console.log("PASS pinned UI, email and passkey entry, password, credentials and simulated pending OAuth MFA markup");
