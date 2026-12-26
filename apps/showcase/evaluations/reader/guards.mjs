import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const tables = [
  "posts", "post_tags", "categories", "tags", "assets", "blog_settings", "redirects",
];
const mark = "update postforge_reader.catalog set writer=pg_current_xact_id(),generation=gen_random_uuid()";
const lock = "select pg_advisory_xact_lock(13744683)";
const probe = "select pg_try_advisory_xact_lock(13744683) as acquired";

export async function rehearse(q) {
  const script = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
  const [{ host, local }] = await q.unsafe(
    "select current_setting('unix_socket_directories') host, inet_server_addr() is null as local",
  );
  assert(local && host.startsWith(process.cwd() + "/pg-") && !process.env.VERCEL);
  await q.unsafe(`CREATE ROLE outpost_showcase_writer LOGIN NOINHERIT;
 CREATE SCHEMA postforge_reader;
 CREATE TABLE postforge_reader.catalog(singleton boolean primary key check(singleton), generation uuid, writer xid8);
 INSERT INTO postforge_reader.catalog VALUES(true,gen_random_uuid(),null);
 CREATE TABLE users(password_hash text);
 CREATE TABLE article_mcp_reviews(post_id uuid, state text, key_id uuid);
 INSERT INTO posts(id,status) VALUES
   ('10000000-0000-4000-8000-000000000001','draft'),
   ('10000000-0000-4000-8000-000000000002','draft');
 INSERT INTO article_mcp_reviews(post_id,state) VALUES
   ('10000000-0000-4000-8000-000000000001','pending');
 GRANT SELECT(id), UPDATE(status) ON posts TO outpost_showcase_writer;
 GRANT SELECT(post_id) ON article_mcp_reviews TO outpost_showcase_writer;
 GRANT USAGE ON SCHEMA postforge_reader TO outpost_showcase_writer;
 GRANT SELECT,UPDATE(writer,generation) ON postforge_reader.catalog TO outpost_showcase_writer;
 SET outpost.cutover='writers-drained'`);
  // Synthetic fixture only. These rights are not a production grant template.
  for (const table of tables) {
    await q.unsafe("GRANT INSERT ON public." + table + " TO outpost_showcase_writer");
    if (["post_tags", "categories", "tags", "blog_settings"].includes(table)) {
      await q.unsafe("CREATE POLICY fixture ON public." + table +
        " FOR INSERT TO outpost_showcase_writer WITH CHECK (true)");
    }
  }
  const rejectPreflight = async (reason) => {
    try {
      await assert.rejects(q.unsafe(script("guards.sql")), reason);
    } finally {
      await q.unsafe("rollback");
    }
  };
  await rejectPreflight(/Missing review trigger/);
  // The portal excludes Drizzle migrations. Match PostForge 0010's invoker
  // boundary in the disposable schema without importing production secrets.
  await q.unsafe(`CREATE FUNCTION public.guard_article_mcp_publication() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM public.article_mcp_reviews
                 WHERE post_id = OLD.id AND state <> 'approved') THEN
        RAISE EXCEPTION USING ERRCODE = 'PF001', MESSAGE = 'Article requires review';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER guard_article_mcp_publication BEFORE UPDATE OF status ON public.posts
      FOR EACH ROW WHEN (NEW.status IN ('published','scheduled'))
      EXECUTE FUNCTION public.guard_article_mcp_publication();`);
  await rejectPreflight(/Unexpected review privileges/);
  await q.unsafe("GRANT SELECT(state,key_id) ON article_mcp_reviews TO outpost_showcase_writer");
  await rejectPreflight(/Unexpected review privileges/);
  await q.unsafe("REVOKE SELECT(key_id) ON article_mcp_reviews FROM outpost_showcase_writer");
  await q.unsafe("GRANT UPDATE(state) ON article_mcp_reviews TO outpost_showcase_writer");
  await rejectPreflight(/Unexpected review privileges/);
  await q.unsafe("REVOKE UPDATE(state) ON article_mcp_reviews FROM outpost_showcase_writer");
  await q.unsafe(script("guards.sql"));
  const [r] = await q.unsafe(
    "select count(*)::int n from pg_trigger where tgtype=62 and tgenabled='A' and tgname='catalog_guard'",
  );
  assert.equal(r.n, 7);
  const insert = (tx, table) => tx.unsafe("insert into public." + table + " default values");
  for (const table of tables) {
    await assert.rejects(q.unsafe("delete from public." + table + " where false"), /Coordinated publisher/);
  }
  await q.unsafe("SET SESSION AUTHORIZATION outpost_showcase_app");
  for (const table of tables) {
    await assert.rejects(insert(q, table), /permission denied/);
  }
  await q.unsafe("RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION outpost_showcase_writer");
  await assert.rejects(q.unsafe("select password_hash from users"), /permission denied/);
  await assert.rejects(q.unsafe("select key_id from article_mcp_reviews"), /permission denied/);
  const publish = (id, status) => q.begin(async (tx) => {
    await tx.unsafe(lock);
    await tx.unsafe(mark);
    const result = await tx.unsafe("update posts set status=$1 where id=$2", [status, id]);
    assert.equal(result.count, 1);
  });
  for (const status of ["published", "scheduled"]) {
    await assert.rejects(publish("10000000-0000-4000-8000-000000000001", status), { code: "PF001" });
  }
  await publish("10000000-0000-4000-8000-000000000002", "published");
  console.log("PASS review privileges, pending publication and scheduling denied, unreviewed ordinary post published");
  for (const table of tables) {
    await assert.rejects(insert(q, table), /Coordinated publisher/);
  }
  for (const missing of [mark, lock]) {
    await assert.rejects(q.begin(async (tx) => {
      await tx.unsafe(missing === mark ? lock : mark);
      await insert(tx, "posts");
    }), /Coordinated publisher/);
  }
  const postgres = createRequire(resolve("portal/package.json"))("postgres");
  const peer = postgres({ host, port: 54991, database: "outpost_showcase", user: "outpost_showcase_writer", max: 1 });
  const generation = async (tx) => (await tx.unsafe("select generation from postforge_reader.catalog"))[0].generation;
  try {
    const before = await generation(peer);
    await q.begin(async (tx) => {
      await tx.unsafe(lock);
      await tx.unsafe(mark);
      for (const table of tables) assert.equal((await insert(tx, table)).count, 1);
      assert.equal((await peer.unsafe(probe))[0].acquired, false);
      assert.equal(await generation(peer), before);
    });
    assert.equal((await peer.unsafe(probe))[0].acquired, true);
    assert.notEqual(await generation(peer), before);
    await assert.rejects(peer.begin(async (tx) => {
      await tx.unsafe(lock);
      await insert(tx, "posts");
    }), /Coordinated publisher/);
  } finally {
    await peer.end();
  }
  await q.unsafe("RESET SESSION AUTHORIZATION; SET outpost.cutover='readers-drained'");
  await q.unsafe(script("rollback.sql"));
  for (const table of tables) await q.unsafe("delete from public." + table + " where false");
  console.log("PASS 7 ALWAYS guards, reader and writer denials, 7 fenced inserts, two sessions, generation visibility and reversal");
}
