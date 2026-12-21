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
 // Reject untrusted callbacks before the SDK can act on receipt metadata.
 const h=request.headers;
 const size=Number(h.get("content-length"));
 if(h.get("ce-type")!=="com.vercel.queue.v2beta" || h.get("ce-vqsqueuename")!==topic ||
    !h.get("ce-vqsreceipthandle") || !Number.isInteger(size) || size<1 || size>512 ||
    h.has("content-encoding"))return new Response(null,{status:403});
 try{verifiedId(await request.clone().json(),topic)}
 catch{return new Response(null,{status:403})}
 return consume(request);
}
