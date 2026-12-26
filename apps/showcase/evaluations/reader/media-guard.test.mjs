import { strict as assert } from "node:assert";
import test from "node:test";
import { canUseCatalog, canUseArticles } from "./media-guard.mjs";

const url = "https://media.example.invalid/cover";
const card = { post: { coverAssetId: null }, coverAsset: null };
const catalog = {
  cards: [card],
  settings: [{ key: "blogTitle", value: "Journal" }],
  media: [],
};
const article = {
  contentMarkdown: "# Journal\nRead [the guide](/guide).",
  htmlDigest: null,
  images: [],
  ogAssetId: null,
};

test("plain text and ordinary navigation stay eligible", () => {
  assert(canUseCatalog(catalog));
  assert(canUseArticles([article]));
  assert(canUseArticles([]));
  assert(canUseCatalog({ ...catalog, cards: [] }));
});

test("an unbound cover or a filtered asset invalidates the whole catalog", () => {
  for (const reference of [
    { ...card, coverAsset: { publicUrl: url } },
    { ...card, post: { coverAssetId: "filtered" } },
    { ...card, coverAsset: { publicUrl: "/api/assets/posts/1/cover" } },
    null,
  ]) {
    assert.equal(canUseCatalog({ ...catalog, cards: [card, reference] }), false);
  }
  assert.equal(canUseCatalog({ ...catalog, media: [{ publicUrl: url }] }), false);
  assert.equal(canUseCatalog({ ...catalog, media: undefined }), false);
  assert.equal(canUseCatalog(null), false);
});

test("social defaults and article assets cannot reuse stale references", () => {
  const settings = [...catalog.settings, { key: "defaultSeoImage", value: url }];
  assert.equal(canUseCatalog({ ...catalog, settings }), false);
  for (const fields of [
    { images: [{ publicUrl: url }] },
    { images: undefined },
    { ogAssetId: "filtered" },
    { contentMarkdown: undefined },
  ]) {
    assert.equal(canUseArticles([article, { ...article, ...fields }]), false);
  }
  assert.equal(canUseArticles(null), false);
});

test("inline, reference and HTML media require authoritative rendering", () => {
  for (const contentMarkdown of [
    "![cover](" + url + ")",
    "![cover][ref]\n\n[ref]: " + url,
    "![cover]\n\n[cover]: " + url,
    "![cover](/api/assets/posts/1/cover)",
    "<PICTURE><source srcset='" + url + "'></PICTURE>",
    "<video poster='" + url + "'></video>",
  ]) {
    assert.equal(canUseArticles([{ ...article, contentMarkdown }]), false);
  }
});

test("only exact public cover references with matching post and asset survive", () => {
  const post = { id: "post", coverAssetId: "cover" };
  const coverAsset = { id: "cover", postId: "post", publicUrl: url };
  const accept = (changes) => canUseCatalog({
    ...catalog, cards: [{ post, coverAsset: { ...coverAsset, ...changes } }],
  });
  assert(accept({}));
  for (const changes of [{id:"other"}, {postId:"other"}, ...[
    url + "?signed=1", url + "#fragment", "https://user@media.example.invalid/cover",
    "http://media.example.invalid/cover", "https://media.example.invalid/api/assets/1",
  ].map(publicUrl => ({ publicUrl }))]) assert.equal(accept(changes), false);
});
