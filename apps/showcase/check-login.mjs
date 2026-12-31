// Offline only. Simulate the Next.js shell and session around the installed UI.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".server-portal");
const read = path => readFileSync(resolve(root, path), "utf8");
const require = createRequire(resolve(root, "package.json"));
assert.match(read("src/components/admin/admin-sign-out-button.tsx"), /await defaultSignOutAccount\(\);\s*(?:\/\/[^\n]*\s*)?window\.location\.replace\("\/"\)/);
assert.ok(read("src/lib/env/secure-auth-from-env.ts").includes('const afterLogoutPath = "/";'));
const name = "@tgoliveira/secure-auth";
assert.equal(JSON.parse(read("package.json")).dependencies[name], "0.16.3");
const locked = JSON.parse(read("package-lock.json")).packages["node_modules/" + name];
assert.equal(locked.version, "0.16.3");
assert.equal(locked.integrity, "sha512-capqMwlRqKGrMPTwylfxq9Qm7vtk9id4VBSHAf4Zt/wTcuQQugp+f9BEMNhGlMmBY/MfajcAqYaAcv+UUs74yg==");
assert.equal(JSON.parse(read("node_modules/" + name + "/package.json")).version, locked.version);
assert.match(read("src/app/login/page.tsx"), /twoStep autoSubmitSavedLogin initialPasswordStep=\{params.step === "password"\}/);
assert.match(read("src/app/login/2fa/page.tsx"), /getLoginTwoFactorInitialUsernameEmail\(/);
assert.match(read("src/app/login/2fa/complete/page.tsx"), /LoginTwoFactorOauthCompletePage as default/);
assert.ok(read("src/app/api/auth/login/oauth-2fa-complete/route.ts").includes("export const POST = secureAuth.routes.loginOauth2faComplete.POST;"));
assert.match(read("src/app/layout.tsx"), /session\.twoFactorPending !== true\) return undefined;/);
assert.match(read("src/components/providers.tsx"), /SessionProvider\s+session=\{initialSession\}/);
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

const emailStep = form("");
const passwordStep = form("step=password");
assert.equal(emailStep("#login-continue:not([hidden])").length, 1);
assert.equal(emailStep("#login-password-block[hidden]").length, 1);
assert.equal(passwordStep("#login-continue[hidden]").length, 1);
assert.equal(passwordStep("#login-password-block:not([hidden])").length, 1);
for (const step of [emailStep, passwordStep]) assert.match(step("button").text(), /passkey/i);
assert.equal(passwordStep('input[autocomplete="current-password"]').length, 1);
for (const $ of [form("mode=credentials"), form("mode=oauth", { twoFactorPending: true })]) {
  assert.equal($('input[autocomplete="one-time-code"]').length, 1);
  assert.match($("body").text(), /backup/i);
}
console.log("PASS pinned UI, email and passkey entry, password, credentials and simulated pending OAuth MFA markup");

const config = read("src/lib/auth/secure-auth.ts");
assert.ok(config.includes('rpId: process.env.VERCEL_ENV === "production" ? "outpost.tgoliveira11.tech"'));
assert.ok(config.includes('origin: process.env.VERCEL_ENV === "production" ? "https://outpost.tgoliveira11.tech"'));
assert.ok(config.includes('originAliasPolicy: "none"'));
assert.match(read("src/components/admin/admin-header.tsx"), /adminNavItems\.filter\([^\n]*"\/admin\/security"[^\n]*\.includes\(href\)/);
assert.ok(read("src/modules/admin/admin-navigation.ts").includes('href: "/admin/security"'));
assert.ok(read("src/components/admin/admin-sidebar.tsx").includes("adminNavItems.map"));
assert.doesNotMatch(read("src/components/admin/secure-auth-admin-page-props.ts"), /appSlug:\s*"postforge"/);
assert.match(read("src/app/admin/security/page.tsx"), /await requireAdminSession\(\)[\s\S]*<AdminSecuritySettingsPanel/);
assert.ok(read("src/components/admin/secure-auth-admin-settings.tsx").includes("<SecuritySettingsPage"));
for (const [route, handler] of [
  ["account/passkeys", "passkeysList.GET"],
  ["account/passkeys/register", "passkeyRegister.POST"],
  ["account/passkeys/[id]", "passkeyById.DELETE"],
  ["auth/passkey/login/options", "passkeyLoginOptions.POST"],
  ["auth/passkey/login/verify", "passkeyLoginVerify.POST"],
]) assert.ok(read("src/app/api/"+route+"/route.ts").includes("secureAuth.routes."+handler), route);
console.log("PASS canonical RP, mobile security navigation and passkey route bindings");
