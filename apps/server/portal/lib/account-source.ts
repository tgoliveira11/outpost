import postgres from "postgres";
import {projectSecret,showcaseProject,mcpProject} from "./project-envelope.ts";
import {pilotRecipient} from "./pilot.ts";

export function sourceUrl(ns:string) {
 const url=new URL(projectSecret(ns,"SOURCE_URL"));
 if(!["postgresql:","postgres:"].includes(url.protocol)||url.username!=="outpost_check_"+ns.replaceAll("-","_")||
    !url.password||url.pathname!==(ns===showcaseProject?"/outpost_showcase":"/neondb")||!url.hostname.endsWith(".neon.tech"))throw Error("forbidden");
 url.search="";
 return url.href;
}

export async function verifyAccount(ns:string,stream:string,email:string) {
 if(stream!=="account" || process.env.PROJECT_MAIL!=="enabled")throw Error("forbidden");
 const normalized=email.trim().toLowerCase();
 if(!normalized || normalized!==process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase())throw Error("forbidden");
 const mac=pilotRecipient(ns,normalized);
 if(ns===showcaseProject || ns===mcpProject)return withSource(ns,stream,{to:normalized},async()=>mac);
 const db=postgres(sourceUrl(ns),{ssl:"verify-full",prepare:true,max:1,connect_timeout:3,onnotice:()=>{}});
 try {
   const [row]=await db`select outpost_check.allowed(${ns},${normalized}) as allowed`;
   if(row?.allowed!==true)throw Error("forbidden");
   return mac;
 } finally { await db.end({timeout:1}); }
}

type Mail={to:string;text?:string;html?:string;tokenDigest?:string;source?:{kind:string;ref:string}};
export function sourceProof(stream:string,mail:Mail){
 const deny=():never=>{throw Error("forbidden")};
 if(stream==="account"){
   if(mail.source)deny();
   const parts=[mail.text??"",mail.html??""];
   const tokens=new Set(parts.flatMap(part=>Array.from(part.matchAll(/(?:[?&]|&amp;)token=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/g),m=>m[1])));
   if(tokens.size===1 && mail.tokenDigest && /^[a-f0-9]{64}$/.test(mail.tokenDigest))return ["link",mail.tokenDigest] as const;
   if(tokens.size || mail.tokenDigest!==undefined || parts.some(p=>/(?:[?&]|&amp;)token=/i.test(p)))deny();
   return ["notice",""] as const;
 }
 const {kind,ref}=mail.source??deny();
 if(mail.tokenDigest!==undefined || !["waitlist","alert","emergency","incident"].includes(stream))deny();
 return [kind,ref] as const;
}

// Pool per validated namespace. Never cache an eligibility result or a lock.
const sources=new Map<string,ReturnType<typeof postgres>>();
function sourcePool(ns:string) {
 const url=sourceUrl(ns);
 let db=sources.get(ns);
 if(!db){
   db=postgres(url,{ssl:"verify-full",prepare:true,max:2,idle_timeout:90,connect_timeout:5,onnotice:()=>{}});
   sources.set(ns,db);
 }
 return db;
}

// The relay needs a second control-pool connection for its separately committed
// reservation and receipt. Never let concurrent MCP source locks exhaust the pool.
let mcpQueue=Promise.resolve();
async function withMcpOwner<T>(email:string,action:()=>Promise<T>):Promise<T>{
 const {controlDb}=await import("./secure.ts");
 const run=mcpQueue.then(async()=>controlDb().begin(async tx=>{
   const [,rows]=await Promise.all([
     tx`select set_config('lock_timeout','2s',true),
       set_config('idle_in_transaction_session_timeout','25s',true)`,
     tx`select 1 from public.users where email=${email} and status='active'
       and email_verified_at is not null for share`
   ]);
   if(rows.length!==1)throw Error("forbidden");
   return await action();
 }));
 mcpQueue=run.then(()=>{},()=>{});
 return await run as T;
}

// Keep the source transaction open through provider acceptance. No transport fallback.
export async function withSource<T>(ns:string,stream:string,mail:Mail,action:()=>Promise<T>):Promise<T>{
 if(process.env.PROJECT_MAIL!=="enabled")throw Error("forbidden");
 let [kind,ref]:[string,string]=[...sourceProof(stream,mail)];
 if(ns===mcpProject){
   if(stream!=="account" || kind!=="notice" || !mail.to || mail.to!==process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase())throw Error("forbidden");
   return withMcpOwner(mail.to,action);
 }
 if(ns===showcaseProject){
   if(stream!=="account" || !mail.to || mail.to!==process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase())throw Error("forbidden");
   if(kind==="link"){
     if(mail.text?.includes("\nhttps://outpost.tgoliveira11.tech/verify-email?token="))kind="verify";
     else if(mail.text?.includes("\nhttps://outpost.tgoliveira11.tech/reset-password?token="))kind="reset";
     else throw Error("forbidden");
   }
 }
 return await sourcePool(ns).begin(async tx=>{
   const [,[row]]=await Promise.all([
     tx`select set_config('lock_timeout','2s',true),
       set_config('idle_in_transaction_session_timeout','25s',true)`,
     tx`select outpost_check.eligible(${ns},${mail.to.trim().toLowerCase()},${stream},${kind},${ref}) as allowed`
   ]);
   if(row?.allowed!==true)throw Error("forbidden");
   return await action();
 }) as T;
}
