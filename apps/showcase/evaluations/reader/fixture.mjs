import { createHash, randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { writeFileSync, renameSync, readFileSync, unlinkSync } from "node:fs";
import assert from "node:assert/strict";

function swap(file, body) {
  const tmp = file + "." + randomUUID();
  writeFileSync(tmp, body, { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
}
export function fixture(root, sql) {
  const base = root + "/.fixture-en";
  const fence = base + ".generation";
  const namespace = "41835706-7191-45d3-9272-47c182829b07";
  function invalidate() {
    swap(fence, "blocked");
  }
  async function rebuild() {
    invalidate();
    // One synthetic writer. No connection to a deployed site.
    const generation = randomUUID();
    // Keep the approved public title inline in the same signed-off generation.
    await sql.unsafe(`insert into blog_settings(key,value,updated_at)
      select 'blogTitle','Inline Journal QA',now()
      where not exists (select from blog_settings where key='blogTitle')`);
    const settings = await sql.unsafe(
      "select key,value from blog_settings where key='blogTitle'",
    );
    const rows =
      await sql.unsafe(`select id,title,slug,published_at as "publishedAt",updated_at as "updatedAt",featured,pinned,
      excerpt,category_id::text as "categoryId",cover_asset_id as "coverAssetId",reading_time_minutes as "readingTimeMinutes",
      content_markdown as markdown from posts where status='published' and published_at<=now()
      order by public_order,published_at desc,updated_at desc,id`);
    const dates = { createdAt: new Date(0), updatedAt: new Date(0) };
    const topics = rows.some((r) => r.categoryId);
    const category = {
      ...dates,
      id: "1",
      slug: "news",
      name: "News",
      description: null,
    };
    const tags = [
      { ...dates, id: "2", slug: "alpha", name: "Alpha" },
      { ...dates, id: "1", slug: "beta", name: "Beta" },
    ];
    const cards = rows.map(({ markdown, ...post }) => ({
      post,
      category: post.categoryId ? category : null,
      tags: post.categoryId ? tags : [],
      coverAsset: null,
    }));
    const articles = rows.map(({ id, slug, updatedAt, markdown }) => ({
      id,
      slug,
      updatedAt,
      images: [],
      htmlDigest: null,
      contentMarkdown: markdown,
      canonicalUrl: null,
      seoTitle: null,
      seoDescription: null,
      ogTitle: null,
      ogDescription: null,
      ogAssetId: null,
    }));
    const wrap = (data) => {
      const payload = JSON.stringify(data);
      const digest = createHash("sha256").update(payload).digest("hex");
      return (
        "gz1:" +
        gzipSync(
          JSON.stringify({
            schema: 1,
            state: "ready",
            namespace,
            generation,
            payload,
            digest,
          }),
        ).toString("base64")
      );
    };
    swap(base + ".articles", wrap(articles));
    swap(
      base,
      wrap({
        cards,
        settings,
        media: [],
        tags: topics ? tags.map((t) => ({ ...t, postCount: 1 })) : [],
        categories: topics ? [{ ...category, postCount: 1 }] : [],
      }),
    );
    swap(fence, generation);
  }
  async function check(origin, stat, peer) {
    const get = async (path) => {
      const responses = await Promise.all(
        [origin, peer].map(async (host) => {
          const response = await fetch(host + path);
          assert.equal(response.status, 200);
          return response.text();
        }),
      );
      for (const marker of [
        "Visible",
        "EditedPublic",
        "UpdatedTitle",
        "Later",
        "Draft",
      ]) {
        assert.equal(
          responses[0].includes(marker),
          responses[1].includes(marker),
          path + marker,
        );
      }
      return responses[0];
    };
    const reads = stat()[1];
    assert((await get("/blog")).includes("Visible"));
    assert.equal(stat()[1], reads);
    const before = readFileSync(base);
    async function fallback() {
      const n = stat()[1];
      assert((await get("/blog")).includes("Visible"));
      assert(stat()[1] > n);
    }
    unlinkSync(base);
    await fallback();
    swap(base, "invalid");
    await fallback();
    swap(base, before);
    swap(fence, randomUUID());
    await fallback();
    await rebuild();
    // Failed invalidation must prevent the synthetic writer from executing SQL.
    let wrote = false;
    async function write(block, mutate) {
      block();
      await mutate();
    }
    await assert.rejects(
      write(
        () => {
          throw Error("offline");
        },
        async () => {
          wrote = true;
        },
      ),
    );
    assert.equal(wrote, false);
    invalidate();
    await sql.begin(async (tx) => {
      await tx.unsafe(
        "UPDATE posts SET title='UpdatedTitle' WHERE slug='article-1'",
      );
      const reads = await Promise.all([get("/blog"), get("/rss.xml")]);
      assert(
        reads.every(
          (t) => t.includes("Visible") && !t.includes("UpdatedTitle"),
        ),
      );
    });
    assert((await get("/blog")).includes("UpdatedTitle"));
    await rebuild();
    // A scheduler must fence the publication and rebuild before declaring it ready.
    assert(!(await get("/blog")).includes("Later"));
    invalidate();
    await sql.unsafe(
      "UPDATE posts SET published_at=now() WHERE slug='article-3'",
    );
    await rebuild();
    assert((await get("/blog")).includes("Later"));
    invalidate();
    await sql.unsafe("UPDATE posts SET status='draft' WHERE slug='article-3'");
    await rebuild();
    async function change(statement, marker, expected) {
      await write(invalidate, () => sql.unsafe(statement));
      for (const phase of ["invalidated", "ready"]) {
        if (phase === "ready") await rebuild();
        for (const path of ["/", "/blog", "/rss.xml"]) {
          const html = await get(path);
          assert.equal(html.includes(marker), expected, phase + path);
          assert(!html.includes("Later"));
        }
      }
    }
    await change(
      "UPDATE posts SET title='EditedPublic' WHERE slug='article-1'",
      "EditedPublic",
      true,
    );
    await change(
      "UPDATE posts SET status='unpublished' WHERE slug='article-1'",
      "EditedPublic",
      false,
    );
    await change(
      "UPDATE posts SET status='published' WHERE slug='article-1'",
      "EditedPublic",
      true,
    );
    await change(
      "DELETE FROM posts WHERE slug='article-1'",
      "EditedPublic",
      false,
    );
    console.log(
      "PASS mutation visibility during invalidation and after rebuild",
    );
  }
  return { rebuild, check };
}
