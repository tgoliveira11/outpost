import {expect,it} from "vitest";
import postgres from "postgres";
import {createHash,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";

it("requires a private pending receipt before accepting a writer marker",async()=>{
 const host=process.env.OP_SOCKET!;
 expect(host.startsWith(process.cwd()+"/pg-")).toBe(true);
 expect(process.env.VERCEL).toBeUndefined();
 const opts={host,port:54991,user:"postgres",max:1};
 const root=postgres({...opts,database:"postgres"});
 const connect=(user:string)=>postgres({...opts,user,database:"outpost_showcase"});
 const owner=connect("postgres"), writer=connect("outpost_showcase_writer"), proof=connect("outpost_showcase_attestor");
 const peer=connect("outpost_showcase_writer"), reader=connect("outpost_showcase_app");
 const script=(name:string)=>readFileSync(process.env.OP_LAB+"/"+name+".sql","utf8");
 try {
  await root.unsafe("create database outpost_showcase");
  await owner.unsafe(script("schema"));
  await owner.unsafe(script("../../db/reader"));
  await owner.unsafe(`update posts set status='scheduled' where title='Later'; create role outpost_showcase_writer login noinherit;
   create schema postforge_reader;
   create table postforge_reader.catalog(singleton boolean primary key, binding text not null,generation uuid,writer xid8);
   insert into postforge_reader.catalog values(true,'installation',gen_random_uuid(),null);
   grant usage on schema postforge_reader to outpost_showcase_writer;
   grant select,update(generation,writer) on postforge_reader.catalog to outpost_showcase_writer;
   grant insert,update(status),select(title) on posts to outpost_showcase_writer;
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
  await owner.unsafe(script("guards"));
  await owner.unsafe(script("prepare-attestor"));
  await owner.unsafe(script("attestation-lab"));
  const projection=script("public-projection");
  await owner.unsafe(projection);
  // Execute the identical SELECT under the reader's existing privileges.
  const payload=async()=> (await reader.unsafe("set timezone='UTC';select ("+projection.split("$$")[1]+") result"))[1][0].result;
  const digest=async()=>createHash("sha256").update(await payload()).digest("hex");
  const previous=await digest();
  await owner.unsafe(script("proof-window"));
  const lock="select pg_advisory_xact_lock(13744683)";
  const mark="update postforge_reader.catalog set generation=$1,writer=pg_current_xact_id()";
  const insert="insert into postforge_reader.pending_proof(tx,binding,generation,etag) values($1,$2,$3,'strong')";
  const g=randomUUID();
  for(const client of [writer,reader]) await expect(client.unsafe(insert,["1","installation",g])).rejects.toThrow(/permission denied/);
  await expect(proof.unsafe("select * from posts")).rejects.toThrow(/permission denied/);
  await expect(proof.unsafe("select * from postforge_reader.pending_proof")).rejects.toThrow(/permission denied/);
  await expect(proof.unsafe(insert,["9223372036854775807","installation",g])).rejects.toThrow(/No active publication/);
  const confirmed=async(id:string,gen:string,site="installation",hash?:string)=>
    proof.unsafe(insert.replace("'strong'","$4"),[id,site,gen,"commit:"+(hash??await digest())]);
  const check=(id:string,gen:string)=>proof.unsafe(insert.replace("'strong'","'authorize:strong'"),[id,"installation",gen]);
  let current="";
  let pending=false;
  for(const mode of ["missing","wrong-site","wrong-generation","rollback","replay","success"]){
    if(mode==="success")await owner.unsafe("update postforge_reader.pending_proof set issued=now()-interval '1 minute'");
    const random=randomUUID();
    const attempt=writer.begin(async tx=>{
      await tx.unsafe(lock);
      const [{id}]=await tx.unsafe("select pg_current_xact_id()::text id");
      current=id;
      expect((await peer.unsafe("select pg_try_advisory_xact_lock(13744683) ok"))[0].ok).toBe(false);
      if(!["missing","replay"].includes(mode)){
        expect((await check(id,random)).count).toBe(0);
        pending=true; // Synthetic store has acknowledged pending.
        await proof.unsafe(insert,[id,mode==="wrong-site"?"other":"installation",mode==="rollback"?g:random]);
      }
      await tx.unsafe(mark,[mode==="wrong-generation"?randomUUID():["wrong-site","success"].includes(mode)?random:g]);
      await tx.unsafe("update posts set status='draft' where title='Visible'");
      await tx.unsafe("insert into posts(title,status,published_at) values ('proof-test','published',now())");
      await expect(confirmed(id,mode==="rollback"?g:random)).rejects.toThrow(/Unconfirmed generation/);
      if(mode==="rollback")throw Error("Rollback");
    });
    if(mode==="success") await attempt;
    else await expect(attempt).rejects.toThrow(mode==="rollback"?/Rollback/:mode==="wrong-site"?/No active publication/:/Pending proof required/);
    if(mode==="success"){
      await expect(confirmed(current,random,"installation",previous)).rejects.toThrow(/Unconfirmed generation/);
      await expect(check(current,random)).rejects.toThrow(/No active publication/);
      expect((await confirmed(current,random)).count).toBe(0);
      await expect(confirmed(current,random,"other")).rejects.toThrow(/Unconfirmed generation/);
      await expect(confirmed(current,g)).rejects.toThrow(/Unconfirmed generation/);
    } else if(mode==="rollback")await expect(confirmed(current,g)).rejects.toThrow(/Unconfirmed generation/);
    const [row]=await owner.unsafe("select count(*)::int n from posts where title='proof-test'");
    expect(row.n).toBe(mode==="success"?1:0);
    expect((await reader.unsafe("select title from posts where title='Visible'")).length).toBe(mode==="success"?0:1);
    expect((await reader.unsafe("select title from posts where title='proof-test'")).length).toBe(mode==="success"?1:0);
    expect(pending).toBe(mode!=="missing");
  }
  expect((await owner.unsafe("select count(*)::int n from postforge_reader.pending_proof"))[0].n).toBe(0);
 }finally{await Promise.all([reader,writer,peer,owner,proof,root].map(c=>c.end()))}
});
