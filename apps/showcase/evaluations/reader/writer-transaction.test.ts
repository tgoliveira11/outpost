// Copy into a disposable PostForge test tree beside the composed reader.
import {expect,it,vi} from "vitest";
import postgres from "postgres";
import {drizzle} from "drizzle-orm/postgres-js";
import {sql} from "drizzle-orm";
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {catalogTransaction} from "./catalog-writer";
import {parseSnapshot} from "./catalog";
const context=vi.hoisted(()=>({} as any));
vi.mock("@/db/get-db",()=>({db:null,publisherDb:()=>context.writer}));
vi.mock("@/db/get-reader",()=>({get db(){return context.reader}}));
vi.mock("./catalog-store",()=>({
  catalogBinding:()=>context.target,
  limit:2097152,
  replaceObject:async (target:any,body:string,etag?:string)=>{
    if(target.file.endsWith(".generation"))return "marker";
    const [row]=await context.observer.unsafe("select count(*)::int n from posts");
    context.events.push([etag?"ready":"pending",row.n]);
    if(context.fail===(etag?"ready":"pending"))throw Error("Storage unavailable");
    if(etag && context.etag!==etag)throw Error("Stale");
    context.body=body;
    return context.etag=randomUUID();
  },
}));
it("rolls back failed invalidation and leaves failed promotion on SQL",async()=>{
 const host=process.env.OP_SOCKET!;
 expect(host.startsWith(process.cwd()+"/pg-")).toBe(true);
 expect(process.env.VERCEL).toBeUndefined();
 vi.stubEnv("READER_CATALOG","true");
 vi.stubEnv("READER_CATALOG_AUTH","oidc");
 vi.stubEnv("READER_CATALOG_STORE","private");
 const connect=(user:string)=>postgres({host,port:54991,user,database:"outpost_showcase",max:1});
 const admin=connect("postgres");
 const client=connect("outpost_showcase_writer");
 const reader=connect("outpost_showcase_app");
 context.target={file:"offline",namespace:randomUUID(),url:""};
 context.events=[];
 context.observer=admin;
 context.writer=drizzle(client);
 try{
  await admin.unsafe(readFileSync(process.env.OP_LAB+"/schema.sql","utf8"));
  await admin.unsafe(readFileSync(process.env.OP_LAB+"/../../db/reader.sql","utf8"));
  context.reader=drizzle(reader);
  await admin.unsafe(`delete from posts;
    insert into blog_settings values ('blogTitle','Allowed',now()),('other','Hidden',now());
    alter table assets add storage_key text, add storage_provider text, add hash text;
    create role outpost_showcase_writer login noinherit;
    create schema postforge_reader;
    create table postforge_reader.catalog(singleton boolean primary key check(singleton),binding text not null,generation uuid,writer xid8);
    insert into postforge_reader.catalog values(true,'wrong',gen_random_uuid(),null);
    grant usage on schema postforge_reader to outpost_showcase_writer;
    grant select on postforge_reader.catalog to outpost_showcase_writer;
    create table users(password_hash text);
    create table article_mcp_reviews(post_id uuid,state text,key_id uuid);
    create function public.guard_article_mcp_publication() returns trigger language plpgsql as $$
    begin
      if exists(select from public.article_mcp_reviews where post_id=old.id and state <> 'approved')
      then raise exception 'Unapproved'; end if;
      return new;
    end $$;
    create trigger guard_article_mcp_publication before update of status on posts
    for each row when (new.status in ('published','scheduled'))
    execute function public.guard_article_mcp_publication();
    set outpost.cutover='writers-drained'`);
  const script=(name:string)=>readFileSync(process.env.OP_LAB+"/"+name+".sql","utf8");
  await admin.unsafe(script("review"));
  await admin.unsafe(script("guards").replace("DO $$",()=>script("writer-access")+"\nDO $$"));
  await expect(client.unsafe("select key_id from article_mcp_reviews")).rejects.toThrow(/permission denied/);
  await expect(client.unsafe("select * from users")).rejects.toThrow(/permission denied/);
  await expect(client.unsafe("insert into blog_settings default values")).rejects.toThrow(/permission denied/);
  const inventory=await admin.unsafe(readFileSync(process.env.OP_LAB+"/writer-inventory.sql","utf8"));
  expect(Number(inventory.find(r=>r.actor==="outpost_showcase_app")?.writers)).toBe(0);
  expect(Number(inventory.find(r=>r.actor==="outpost_showcase_writer")?.writers)).toBe(1);
  const write=()=>catalogTransaction(async tx=>{await tx.execute(sql`insert into posts(title,status) values('Synthetic','draft')`);return "committed"});
  await expect(write()).rejects.toThrow(/binding mismatch/);
  await admin.unsafe("update postforge_reader.catalog set binding='offline'");
  context.fail="pending";
  await expect(write()).rejects.toThrow("Storage unavailable");
  context.fail="ready";
  expect(await write()).toBe("committed");
  expect(JSON.parse(context.body).state).toBe("pending");
  context.fail=null;
  expect(await write()).toBe("committed");
  const [record]=await admin.unsafe("select generation from postforge_reader.catalog");
  const projection=parseSnapshot(context.body,context.target.namespace);
  expect(projection?.generation).toBe(record.generation);
  expect(projection?.data.settings).toEqual([{key:"blogTitle",value:"Allowed"}]);
  expect(projection?.data.cards).toEqual([]);
  await expect(client.unsafe("update posts set title=null")).rejects.toThrow(/Coordinated publisher/);
  await expect(reader.unsafe("insert into public.posts(title) values ('denied')")).rejects.toThrow(/permission denied/);
  expect(context.events).toEqual([["pending",0],["pending",0],["ready",1],["pending",1],["ready",2]]);
  const publish=(cover:string|null)=>catalogTransaction(tx=>tx.execute(sql`
    insert into posts(id,title,slug,published_at,status,featured,pinned,cover_asset_id)
    values(gen_random_uuid(),'Published',gen_random_uuid()::text,now(),'published',false,false,${cover}::uuid)`));
  await publish(null);
  const visible=parseSnapshot(context.body,context.target.namespace);
  expect(visible?.data.cards.map(c=>c.post.title)).toEqual(["Published"]);
  // Negative control in a disposable DB. Demonstrate why the same login must
  // not be the sole authority for both fencing and standalone DML.
  const ready=context.body;
  await client.begin(async tx=>{
    await tx.unsafe("select pg_advisory_xact_lock(13744683)");
    await tx.unsafe("update postforge_reader.catalog set generation=gen_random_uuid(),writer=pg_current_xact_id()");
    const changed=await tx.unsafe("update posts set status='draft' where status='published'");
    expect(changed.count).toBe(1);
  });
  expect(await reader.unsafe("select id from posts")).toHaveLength(0);
  expect(context.body).toEqual(ready);
  expect(parseSnapshot(context.body,context.target.namespace)?.data.cards).toHaveLength(1);
  await write();
  expect(parseSnapshot(context.body,context.target.namespace)?.data.cards).toHaveLength(0);
  const assetId=randomUUID();
  await publish(assetId);
  expect(JSON.parse(context.body).state).toBe("pending");
  await catalogTransaction(tx=>tx.execute(sql`
    insert into assets(id,post_id,public_url) select cover_asset_id,id,'https://media.example.invalid/cover'
    from posts where cover_asset_id=${assetId}::uuid`));
  const withCover=parseSnapshot(context.body,context.target.namespace);
  expect(withCover?.data.cards.some(c=>c.coverAsset?.id===assetId)).toBe(true);
  await catalogTransaction(tx=>tx.execute(sql`delete from assets where id=${assetId}::uuid`));
  expect(JSON.parse(context.body).state).toBe("pending");
  await admin.unsafe("set outpost.cutover='readers-drained'");
  await admin.unsafe(script("rollback").replace("DROP FUNCTION",()=>script("writer-revert")+"\nDROP FUNCTION"));
  await expect(client.unsafe("select title from posts")).rejects.toThrow(/permission denied/);
 }finally{await reader.end();await client.end();await admin.end()}
});
