import {expect,it,vi} from "vitest";
import {drizzle} from "drizzle-orm/postgres-js";
import {sql} from "drizzle-orm";
import postgres from "postgres";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
const state=vi.hoisted(()=>({} as any));
vi.mock("@/db/get-reader",()=>({get db(){return state.reader}}));
vi.mock("@/db/get-db",()=>({publisherDb:()=>state.writer}));
vi.mock("postgres",async original=>{
 const {default:pg}=await original<any>();
 return {default:(url:any)=>typeof url==="string"?((...args:any[])=>state.proof(...args)):pg(url)}
});
vi.mock("./pending",async original=>({...await original<any>(),verifyCaller:async()=>{}}));
vi.mock("@vercel/blob",()=>({
  head:async(url:string)=>({url,etag:state.etag,size:state.body.length}),
  put:async(key:string,body:string,opts:any)=>{
   if(state.etag!==opts.ifMatch||state.fail)throw Error("CAS");
   state.body=body;state.etag=randomUUID();
  },
  get:async(url:string)=>({stream:new Response(state.body).body,blob:{url,size:state.body.length}})
}));
vi.mock("./client",()=>({control:async(op:string,tx:string,generation:string,payload:string)=>{
 const reply:any={setHeader(){},status(n:number){this.code=n;return this},end(){}};
 await handler({method:"POST",headers:{"content-type":"application/json"},body:{op,tx,generation,payload}},reply);
 if(reply.code!==204)throw Error("Rejected");
}}));
import handler from "./service";
import {catalogTransaction} from "./catalog-writer";
import {parseSnapshot} from "./catalog";
it("drives the complete authority and writer against independent SQL sessions",async()=>{
 const host=process.env.OP_SOCKET!;
 expect(host.startsWith(process.cwd()+"/pg-")).toBe(true);
 expect(process.env.VERCEL).toBeUndefined();
 const connect=(user:string,database="outpost_showcase")=>postgres({host,port:54991,user,database,max:1});
 const owner=connect("postgres"),root=connect("postgres","postgres"),writer=connect("outpost_showcase_writer"),
 reader=connect("outpost_showcase_app"),proof=connect("outpost_showcase_attestor");
 const script=(name:string)=>readFileSync(process.env.OP_LAB+"/"+name+".sql","utf8");
 try {
  await root.unsafe("create database outpost_showcase");
  await owner.unsafe(script("schema"));
  await owner.unsafe(script("../../db/reader"));
  const namespace=randomUUID(),origin="https://yizltpziffaeinzf.private.blob.vercel-storage.com";
  await owner.unsafe(`delete from posts;
   create role outpost_showcase_writer login noinherit;
   create schema postforge_reader;
   create table postforge_reader.catalog(singleton boolean primary key,binding text not null,generation uuid,writer xid8);
   insert into postforge_reader.catalog values(true,'${origin}/reader-catalog/${namespace}.json',gen_random_uuid(),null);
   grant usage on schema postforge_reader to outpost_showcase_writer;
   create table article_mcp_reviews(post_id uuid,state text,key_id uuid);
   grant select(post_id,state) on article_mcp_reviews to outpost_showcase_writer;
   create function public.guard_article_mcp_publication() returns trigger language plpgsql as $$
   begin
    if exists(select from public.article_mcp_reviews where post_id=old.id and state <> 'approved')
    then raise exception 'Unapproved'; end if;
    return new;
   end $$;
   create trigger guard_article_mcp_publication before update of status on posts
   for each row when (new.status in ('published','scheduled'))
   execute function public.guard_article_mcp_publication();
   set outpost.cutover='writers-drained'; set outpost.lab='synthetic-only'`);
  await owner.unsafe(script("prepare-attestor"));

  const {install,reverse}=await import(process.env.OP_LAB+"/migration.mjs");
  await owner.unsafe(install(namespace));
  await owner.unsafe("alter role outpost_showcase_attestor login");
  Object.assign(state,{reader:drizzle(reader),writer:drizzle(writer),proof,body:"{}",etag:randomUUID()});
  for(const [k,v] of Object.entries({READER_CATALOG:"true",READER_CATALOG_AUTH:"oidc",READER_CATALOG_STORE:"private",
    READER_CATALOG_NAMESPACE:namespace,READER_CATALOG_ORIGIN:origin,READER_BLOB_STORE_ID:"store_yIZLTpZiffAeiNZF",
    VERCEL_ENV:"production",VERCEL_PROJECT_ID:"prj_Ak15Gj4Sy3XAE984Amq9jcInMyuZ",VERCEL_OIDC_TOKEN:"synthetic",
    PROOF_DATABASE_URL:"postgresql://outpost_showcase_attestor:local-only@ep-aged-voice-b6kn1nuq.c-2.sa-east-1.aws.neon.tech/outpost_showcase"}))vi.stubEnv(k,v);
  vi.stubEnv("DATABASE_URL",undefined);
  const post=randomUUID();
  const publish=()=>catalogTransaction(tx=>tx.execute(sql`insert into posts(id,title,slug,content_markdown,status,published_at,pinned,featured)
    values(${post}::uuid,'Visible','visible','Public body','published',now(),false,false)`));
  state.fail=true;
  await expect(publish()).rejects.toThrow(/Rejected/);
  expect(await reader.unsafe("select * from posts")).toHaveLength(0);
  state.fail=false;
  await publish();
  const snapshot=()=>parseSnapshot(state.body,namespace)?.data;
  expect(snapshot()?.cards).toHaveLength(1);
  expect(snapshot()?.articles[0].contentMarkdown).toBe("Public body");
  await catalogTransaction(tx=>tx.execute(sql`update posts set content_markdown='Edited',updated_at=now() where id=${post}::uuid`));
  expect(snapshot()?.articles[0].contentMarkdown).toBe("Edited");
  await catalogTransaction(tx=>tx.execute(sql`update posts set status='draft' where id=${post}::uuid`));
  expect(snapshot()?.cards).toHaveLength(0);
  expect(snapshot()?.articles).toEqual([]);
  await owner.unsafe("set outpost.cutover='readers-drained'");
  await proof.end();
  await owner.unsafe("alter role outpost_showcase_attestor nologin");
  await owner.unsafe(reverse());
  await expect(writer.unsafe("update posts set title=null")).rejects.toThrow(/permission denied/);
  await owner.unsafe("update posts set title=null where false");
  await owner.unsafe("set outpost.cutover='writers-drained'");
  await owner.unsafe(install(namespace));
  await owner.unsafe("alter role outpost_showcase_attestor login");
  state.proof=connect("outpost_showcase_attestor");
  await catalogTransaction(async()=>{});
  await state.proof.end();
  expect(snapshot()?.cards).toHaveLength(0);
  expect(snapshot()?.articles).toEqual([]);
  await owner.unsafe("set outpost.cutover='readers-drained'");
  await proof.end();
  await owner.unsafe("alter role outpost_showcase_attestor nologin");
  await owner.unsafe(reverse());
 }finally{await Promise.all([owner,root,reader,writer,proof].map(c=>c.end()))}
});
