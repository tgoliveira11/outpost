// Run inside a disposable portal. Stub unrelated panels and persistence only.
import { build } from "esbuild";
const { chromium } = await import(process.env.PF_PLAYWRIGHT || "playwright");
import assert from "node:assert/strict";
import fs from "node:fs";
const file = "src/components/admin/posts/post-editor-form.tsx";
const stubs = new Map(
  [
    ...fs
      .readFileSync(file, "utf8")
      .matchAll(/import { (\w+) } from "([^"]+)";/g),
  ]
    .filter(([, name]) =>
      /^(Compact|Admin|Editor|Markdown|Post(?!Seo))/.test(name),
    )
    .map(([, name, path]) => [path, name]),
);
const out = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
import {createRoot} from 'react-dom/client'
import {PostEditorForm} from './${file}'
window.saves=[]
import {origin} from './src/outpost/guides'
createRoot(document.body).render(<PostEditorForm bundle={{siteBaseUrl:origin,post:{title:"Title",status:"draft",slug:"old",id:"dummy"},tagIds:[]}} assets={[]} tags={[]} categories={[]}/>)`,
  },
  write: false,
  bundle: true,
  jsx: "automatic",
  plugins: [
    {
      name: "test",
      setup(b) {
        b.onResolve({ filter: /.*/ }, ({ path }) =>
          stubs.has(path) || path.endsWith("admin-posts.actions")
            ? { path, namespace: "test" }
            : undefined,
        );
        b.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({
          contents: stubs.has(path)
            ? "export const " + stubs.get(path) + "=()=>null"
            : "export const updatePostAction=()=>{};export async function autosavePostAction(id,f){window.saves.push(Object.fromEntries(f));return {ok:true}}",
        }));
      },
    },
  ],
});
const browser = await chromium.launch();
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(3500);
  p.on("pageerror", (e) => console.error(e.message));
  const requests = [];
  await p.route("**/*", (r) => {
    requests.push(r.request().method());
    return r.abort();
  });
  await p.setContent("<body></body>");
  await p.addScriptTag({ content: out.outputFiles[0].text });
  await p.locator("summary").click();
  const s = p.locator("[name=slug]"),
    c = p.locator("[name=canonicalUrl]"),
    preview = p
      .locator("[aria-live=polite]")
      .filter({ hasText: /Automatic|Custom/ });
  async function type(l, v) {
    await l.fill("");
    await l.pressSequentially(v, { delay: 30 });
    assert.equal(await l.inputValue(), v);
  }
  await type(s, "new-story");
  assert.match(
    await preview.innerText(),
    /Automatic: https:\/\/outpost.tgoliveira11.tech\/blog\/new-story/,
  );
  await p.waitForFunction(() => window.saves.at(-1)?.slug === "new-story");
  await type(c, "https://example.org/first");

  await p.waitForFunction(
    () => window.saves.at(-1)?.canonicalUrl === "https://example.org/first",
  );
  assert.equal(await c.inputValue(), "https://example.org/first");
  await type(s, "second");
  assert.equal(await preview.innerText(), "Custom: https://example.org/first");
  await c.fill("");
  assert.equal(
    await preview.innerText(),
    "Automatic: https://outpost.tgoliveira11.tech/blog/second",
  );
  await p.waitForFunction(
    () =>
      window.saves.at(-1)?.slug === "second" &&
      window.saves.at(-1)?.canonicalUrl === "",
  );
  assert.deepEqual(requests, []);
  console.log("PASS");
} finally {
  await browser.close();
}
