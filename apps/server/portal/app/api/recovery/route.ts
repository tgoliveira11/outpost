import postgres from "postgres";
import {handleCallback} from "@vercel/queue";
import {topic,verifiedId} from "@/lib/guard-queue";
import {checkRecovery,type State} from "@/lib/recovery";
import {wakeWorker} from "@/lib/wake-worker";

export const runtime="nodejs";
export const maxDuration=60;
let pool:ReturnType<typeof postgres>|undefined;
async function read(id:string):Promise<State>{
 const url=new URL(process.env.DATABASE_URL!);
 if(!["postgres:","postgresql:"].includes(url.protocol)||url.username!=="outpost_server_app"||
    url.pathname!=="/outpost_server"||!url.password||!url.hostname.endsWith(".neon.tech"))
   throw Error("Unavailable");
 url.search="";
 const sql=pool??=postgres(url.href,{ssl:"verify-full",max:2,idle_timeout:20,connect_timeout:5,onnotice:()=>{}});
 return sql.begin(async tx=>{
   await tx`set local role op_api`;
   const [row]=await tx`select project_mail.guard_state(${id}) as state`;
   return row!.state as State;
 });
}
const consume=handleCallback(async (data,metadata)=>{
 const id=verifiedId(data,metadata.topicName);
 const shadow=process.env.OUTPOST_RECOVERY==="shadow";
 const result=await checkRecovery(id,read,()=>wakeWorker(),shadow);
 if(shadow)console.info("outpost.guard.shadow",result);
},{
 visibilityTimeoutSeconds:45,
 retry:(error,meta)=>({afterSeconds:error instanceof Error && error.message==="Recovery pending"
   ?10:Math.min(60,2**Math.min(6,meta.deliveryCount))+Math.floor(Math.random()*3)})
});
export async function POST(request:Request){
 if(!["shadow","guarded"].includes(process.env.OUTPOST_RECOVERY??""))return new Response(null,{status:404});
 // Inline notifications carry the signed guard. Reference notifications
 // require the SDK to retrieve it with the deployment's queue credentials.
 // Both paths authenticate the payload in the handler before any database IO.
 const h=request.headers;
 const group=h.get("ce-vqsconsumergroup")??"";
 const message=h.get("ce-vqsmessageid")??"";
 const region=h.get("ce-vqsregion");
 const denied=()=>new Response(null,{status:403});
 if(h.get("ce-type")!=="com.vercel.queue.v2beta" || h.get("ce-vqsqueuename")!==topic ||
    !/^[a-zA-Z0-9_-]{1,256}$/.test(group) || !/^[a-zA-Z0-9_-]{1,256}$/.test(message) ||
    (region!==null && !/^[a-z]{2,5}[0-9]{1,2}$/.test(region)) ||
    h.has("content-encoding"))return denied();
 const inline=!!h.get("ce-vqsreceipthandle");
 const limit=inline?512:0;
 const length=h.get("content-length");
 if(length!==null && (!/^\d+$/.test(length)||Number(length)>limit))return denied();
 const reader=request.clone().body?.getReader();
 try{
   const bytes=new Uint8Array(limit);
   let size=0;
   while(reader){
     const {done,value}=await reader.read();
     if(done)break;
     if(size+value.length>limit){void reader.cancel();return denied()}
     bytes.set(value,size);
     size+=value.length;
   }
   if(length!==null && size!==Number(length))return denied();
   if(inline)verifiedId(JSON.parse(new TextDecoder().decode(bytes.subarray(0,size))),topic);
 }catch{return denied()}
 return consume(request);
}
