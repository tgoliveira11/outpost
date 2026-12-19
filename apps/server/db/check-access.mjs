// Run from a protected operator session. Never print connection strings or query results.
import assert from "node:assert/strict";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { authSchema } from "@tgoliveira/secure-auth/drizzle/schema";

export async function checkAccess(connectionString, role) {
  const reader = role === "outpost_showcase_app";
  const verifier = role === "outpost_verifier";
  assert.ok(reader || verifier || role === "outpost_server_app");
  const db = reader ? "outpost_showcase" : "outpost_server";
  const other = reader ? "outpost_server" : "outpost_showcase";
  const uri = new URL(connectionString);
  assert.equal(uri.pathname, "/" + db);
  assert.equal(uri.username, role);
  assert.equal(uri.searchParams.get("sslmode"), "verify-full");
  const client = new pg.Client({connectionString,connectionTimeoutMillis:10000, statement_timeout:3000, query_timeout:5000});
  client.on("error", () => console.error("Database session disconnected"));
  try {
    await client.connect();
    const one = async sql => (await client.query(sql)).rows[0];
    await client.query("BEGIN READ ONLY");
    const actor = await one(`SELECT current_user AS role,current_database() AS db,
      has_database_privilege(current_user,'${other}','CONNECT') AS foreign_access,
      has_table_privilege(current_user,'public.api_keys','SELECT') AS can_verify,
      rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls AS privileged
      FROM pg_roles WHERE rolname=current_user`);
    assert.deepEqual(actor,{role,db,foreign_access:false,can_verify:verifier,privileged:false});
    if (reader) {
      const acl = await one(`SELECT to_regclass('posts')='outpost_reader.posts'::regclass AS projected,
        has_table_privilege('public.posts','SELECT') AS raw,
        has_table_privilege('public.posts','INSERT') AS writable`);
      assert.deepEqual(acl,{projected:true,raw:false,writable:false});
      for (const name of ["posts","assets","blog_settings","tags","categories","post_tags","redirects"]) {
        await client.query("SELECT * FROM "+name+" LIMIT 0");
      }
      assert.equal((await one(`SELECT count(*) FROM posts
        WHERE status IS DISTINCT FROM 'published' OR published_at IS NULL OR published_at>statement_timestamp()`)).count,"0");
    } else if (verifier) {
      await drizzle(client).select().from(authSchema.apiKeys).limit(0);
      const acl = await one(`SELECT has_column_privilege('public.api_keys','last_used_at','UPDATE') AS touch,
        has_column_privilege('public.api_keys','key_hash','UPDATE') AS rewrite,
        has_table_privilege('public.users','SELECT') AS users`);
      assert.deepEqual(acl,{touch:true,rewrite:false,users:false});
    } else {
      await client.query("SET LOCAL ROLE op_identity");
      assert.equal((await one("SELECT has_schema_privilege('outpost_identity','USAGE') AND has_function_privilege('outpost_identity.resolve(uuid,text,text[])','EXECUTE') AS permitted")).permitted,true);
      await client.query("SET LOCAL ROLE op_api");
      assert.equal((await one("SELECT has_schema_privilege('op','USAGE') AND has_function_privilege('op.current_policy(text)','EXECUTE') AS permitted")).permitted,true);
      assert.equal((await one(`SELECT count(*) AS n FROM pg_constraint
        WHERE convalidated AND contype='c' AND (
          (conrelid='op.messages'::regclass AND conname='messages_pq_snapshot') OR
          (conrelid='op.inbox'::regclass AND conname='inbox_pq_body'))`)).n,"2");
      assert.equal((await one("SELECT count(*) FROM op.messages")).count,"0");
      assert.equal((await one("SELECT row_security_active('op.messages') AS active")).active,true);
    }
    await client.query("ROLLBACK");
  } finally { await client.end(); }
}
if (import.meta.main) {
  try {
    const role = process.argv[2];
    await checkAccess(process.env[role === "outpost_verifier" ? "SECURE_AUTH_DATABASE_URL" : "DATABASE_URL"],role);
    console.log("PASS database identity, scope and capabilities");
  } catch { console.error("Database access check failed"); process.exitCode=1; }
}
