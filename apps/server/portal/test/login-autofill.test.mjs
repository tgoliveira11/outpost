import { test } from "node:test";
import { createRequire, registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import ts from "typescript";
import { parseFragment } from "parse5";

const require = createRequire(import.meta.url);
const { createElement: h } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime.js");
const { SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime.js");
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("sign-out requires an explicit return to the login form", () => {
  assert.match(read("../app/admin/security.tsx"), /callbackUrl:\s*"\/signed-out"/);
  assert.match(read("../lib/secure.ts"), /afterLogoutPath:\s*"\/signed-out"/);
  const page = read("../app/signed-out/page.tsx");
  assert.match(page, /href="\/login"/);
  assert.doesNotMatch(page, /<form|<input|redirect\(/i);
});

// Render the portal's actual TSX with the installed package. Only the server
// challenge and Next request context are fixtures. Browser ceremonies run in QA.
test("official owner login renders both passkey choices and credential MFA before hydration", async t => {
  const root = new URL("../app/login/", import.meta.url);
  const config = {
    appSlug: "outpost-server", messages: {}, paths: {afterLogin: "/admin"},
    sessionPolicy: {singleActiveSession: true}, oauthProviderIds: [],
  };
  const fixtures = {
    "@/lib/secure": `exports.invited = email => email === "owner@example.invalid";
      exports.secureAuth = {uiConfig: ${JSON.stringify(config)}, getServices: () => "owner@example.invalid"};`,
    "@tgoliveira/secure-auth/next": "exports.getLoginTwoFactorInitialUsernameEmail = async services => services();",
  };
  const hooks = registerHooks({
    resolve(id, ctx, next) {
      if (ctx.parentURL?.startsWith(root.href)) {
        if (Object.hasOwn(fixtures, id)) return {url: new URL(id+".fixture", root).href, shortCircuit: true};
        if (id === "./providers") return {url: new URL("providers.tsx", root).href, shortCircuit: true};
      }
      return next(id, ctx);
    },
    load(url, ctx, next) {
      if (!url.startsWith(root.href)) return next(url, ctx);
      if (url.endsWith(".fixture")) {
        const key = url.slice(root.href.length, -8);
        return {format:"commonjs", source:fixtures[key], shortCircuit:true};
      }
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: {module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022},
      });
      return {format:"commonjs", source:outputText, shortCircuit:true};
    }
  });
  t.after(() => hooks.deregister());
  const Layout = require("../app/login/layout.tsx").default;
  const Login = require("../app/login/page.tsx").default;
  const Factor = require("../app/login/2fa/page.tsx").default;
  function render(page, query) {
    const html = renderToStaticMarkup(h(AppRouterContext.Provider, {value:{}},
      h(SearchParamsContext.Provider, {value:new URLSearchParams(query)}, h(Layout, null, page))));
    const controls = [];
    function visit(node) {
      if (node.tagName) controls.push(Object.fromEntries(node.attrs.map(a => [a.name, a.value])));
      node.childNodes?.forEach(visit);
    }
    visit(parseFragment(html));
    return { html, controls };
  }
  for (const password of [false, true]) {
    const params = password ? { step:"password" } : {};
    const { html, controls } = render(await Login({searchParams:Promise.resolve(params)}), params);
    const byId = id => controls.find(c => c.id === id);
    assert.equal(byId("login-credentials-form").action, "/login");
    assert.equal(byId("login-email").autocomplete, "username");
    assert.equal(byId("login-password").autocomplete, "current-password");
    assert.equal("hidden" in byId("login-password-block"), !password);
    assert.equal("hidden" in byId("login-continue"), password);
    assert.equal("hidden" in byId("login-submit"), !password);
    assert.match(html, /Checking passkey support/);
    assert.doesNotMatch(html, /Continue with (Google|Apple|Microsoft|GitHub)/);
  }
  const {controls} = render(await Factor(), {mode:"oauth"});
  assert.ok(controls.some(c => c.action === "/login/2fa" && c.method === "post"));
  assert.ok(controls.some(c => c.name === "mode" && c.value === "credentials"));
  assert.ok(controls.some(c => c.name === "username" && c.value === "owner@example.invalid" && "readonly" in c));
  assert.ok(controls.some(c => c.autocomplete === "one-time-code" && c.type === "text" && c.maxlength === "6"));
  assert.ok(controls.some(c => c.name === "backupCode"));
});
