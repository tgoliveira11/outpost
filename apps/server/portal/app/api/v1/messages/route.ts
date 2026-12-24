import {armRecovery} from "@/lib/recovery";
import {schedule} from "@/lib/guard-queue";
import {prepareHint} from "@/lib/revision-hint";
import {decisionRevision} from "@/lib/service-vault";
import {after} from "next/server";
import {warmWorker,wakeWorker} from "@/lib/wake-worker";
import {projectMode,pilotMode,verifyPilot} from "@/lib/pilot";
import {randomUUID} from "node:crypto";
import {createSecureAuth} from "@tgoliveira/secure-auth/next";
import {authSchema} from "@tgoliveira/secure-auth/drizzle/schema";
import {drizzle} from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {verifyAccount,withSource} from "@/lib/account-source";
import {controlDb,secureAuth} from "@/lib/secure";
import {hosted} from "@/lib/projects";
import {type Config,projectInput,prepareProject,showcaseProject} from "@/lib/project-envelope";

export const runtime="nodejs";
const reply=(status:number,body:object={})=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
function connect(){
 const u=new URL(process.env.SECURE_AUTH_DATABASE_URL!);
 if(!["postgresql:","postgres:"].includes(u.protocol) || u.username!=="outpost_verifier" || u.pathname!=="/outpost_server" ||
    !u.password || !u.hostname.endsWith(".neon.tech"))throw Error("unavailable");
 u.search="";
 const sql=postgres(u.href,{ssl:"verify-full",max:3,prepare:true,connect_timeout:5,onnotice:()=>{}});
 const auth=createSecureAuth({...secureAuth.config,db:drizzle(sql,{schema:authSchema}),apiKeys:{enabled:true}});
 const app=new URL(process.env.DATABASE_URL!);
 if(!["postgresql:","postgres:"].includes(app.protocol)||app.username!=="outpost_server_app"||
   app.pathname!=="/outpost_server"||!app.password||!app.hostname.endsWith(".neon.tech"))throw Error("unavailable");
 app.search="";
 return {sql:postgres(app.href,{ssl:"verify-full",max:3,prepare:true,connect_timeout:5,onnotice:()=>{}}),auth};
}
let instance:ReturnType<typeof connect>|undefined;
let minute=-1,count=0;
export async function POST(req:Request){
 if(!hosted() || !projectMode() || req.url!=="https://outpost-server.vercel.app/api/v1/messages")return reply(404);
 const h=req.headers;
 if(h.has("origin")||h.has("content-encoding")||h.get("x-forwarded-proto")!=="https")return reply(403);
 if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(h.get("content-type")??""))return reply(415);
 const len=Number(h.get("content-length"));
 if(!Number.isInteger(len)||len<=0||len>98304)return reply(413);
 const token=/^Bearer (sa_[\w-]{32})$/.exec(h.get("authorization")??"")?.[1];
 const occurrence=h.get("idempotency-key")??"",stream=h.get("x-outpost-stream")??"account";
 if(!token)return reply(401);
 if(!/^[\w-]{8,128}$/.test(occurrence) || !["account","waitlist","incident","emergency","alert"].includes(stream))return reply(400);
 const now=Math.floor(Date.now()/60000);
 if(now!==minute){minute=now;count=0}
 if(++count>120)return reply(429);
 try{
  const raw=await req.text();
  if(Buffer.byteLength(raw)!==len)return reply(400);
  const data=JSON.parse(raw);
  if(JSON.stringify(data)!==raw)return reply(400);
  const {sql,auth}=instance??=connect();
  const {apiKeyService}=await auth.getServices();
  const key=await apiKeyService.validateKey(token);
  if(!key||key.scopes.length!==1||key.scopes[0]!=="messages:send")return reply(401);
  // Incident proofs can be blocked for extended periods. Avoid speculative calls.
  const incident=stream==="incident";
  if(!incident && !pilotMode())void warmWorker();
  let shadowId:string|undefined;
  let pending:Promise<string|undefined>|undefined;
  const response=await sql.begin(async sql=>{
  await sql`set local role op_api`;
  const [row]=await sql`select project_mail.policy(${key.keyId}) as policy`;
  const cfg=row!.policy as Config;
  const input=projectInput(cfg.slug,stream,data,h.get("x-outpost-client"));
  if(pilotMode())verifyPilot(cfg.slug,stream,input);
  const id=randomUUID();
  const {recipient,fingerprint,sealed}=await prepareProject(cfg,id,stream,input);
  if(!incident && !pilotMode()){
    pending=prepareHint(cfg.slug,id,decisionRevision);
  }
  if(cfg.full_delivery){
    await withSource(cfg.slug,stream,input,async()=>true);
    await controlDb()`select project_mail.refresh_source(${cfg.slug},${recipient},${stream})`;
  }else if(!pilotMode()){
    const mac=cfg.slug===showcaseProject ? await withSource(cfg.slug,stream,input,async()=>recipient) : await verifyAccount(cfg.slug,stream,input.to);
    if(mac!==recipient)throw Error("forbidden");
    await controlDb()`select project_mail.refresh_canary(${cfg.slug},${mac})`;
  }
  const [result]=await sql`select project_mail.enqueue(${key.keyId},${cfg.slug},${cfg.revision},${id},
   ${occurrence},${fingerprint},${recipient},${stream},${sql.json({...sealed})}::jsonb,${input.expiresAt}) as receipt`;
  const receipt=result!.receipt;
  if(!receipt.deduplicated){
    if(incident && !pilotMode()){
      void warmWorker();
      pending=prepareHint(cfg.slug,id,decisionRevision);
    }
    const mode=process.env.OUTPOST_RECOVERY;
    if(process.env.OUTPOST_LEGACY_QUEUE==="disabled-and-drained" && mode!=="guarded")throw Error("Recovery required");
    if(mode && !["shadow","guarded","off"].includes(mode))throw Error("Recovery configuration");
    if(mode==="guarded"){
      try{await armRecovery(sql,id,schedule)}
      catch{throw Error("Recovery unavailable")}
    }
    if(mode==="shadow")shadowId=id;
  }
  return reply(receipt.deduplicated?200:202,{...receipt,correlationId:randomUUID()});
  });
  // postgres.js resolves begin only after COMMIT. A failed hint cannot undo acceptance.
  if(response.status===202){
    try {after(async()=>{
      const hint=await Promise.race([pending,new Promise<undefined>(resolve=>setTimeout(resolve,100))]);
      const wake=wakeWorker(hint);
      if(shadowId){
        try{
          if(!(await schedule(shadowId,10)).messageId)throw Error("Deferred");
        }catch{console.warn("Shadow recovery unavailable")}
      }
      await wake;
    })} catch {console.warn("Worker scheduling unavailable")}
  }
  return response;
 }catch(e){
  const code=(e as {code?:string}).code;
  if(e instanceof SyntaxError || (e instanceof Error && (e.name==="ZodError"||e.message==="invalid")))return reply(400);
  if(code==="42501"||code==="P0002"||(e instanceof Error && e.message==="forbidden"))return reply(403);
  return reply(code==="PZ409"?409:code==="PZ429"?429:503);
 }
}
