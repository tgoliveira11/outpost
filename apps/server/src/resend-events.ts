import {createHmac, timingSafeEqual} from "node:crypto";

const maxBytes=256*1024;
const events=new Set(["sent","delivered","delivery_delayed","bounced","complained","failed","opened","clicked","suppressed","scheduled"]);
export interface ResendFact { eventId:string; receiptId:string; kind:string; occurredAt:string }
type Store=(fact:ResendFact)=>Promise<void>;
const empty=(status:number)=>new Response(null,{status,headers:{"cache-control":"no-store"}});

export async function receiveResend(req:Request,secret:string|undefined,store:Store) {
  if(req.method!=="POST") return empty(405);
  if(!secret || !/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(secret)) return empty(503);
  const key=Buffer.from(secret.slice(6),"base64");
  if(key.length<24 || key.toString("base64").replace(/=+$/,"")!==secret.slice(6).replace(/=+$/,"")) return empty(503);
  if(!req.body || req.headers.has("content-encoding") ||
     !/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers.get("content-type")??"")) return empty(415);
  const eventId=req.headers.get("svix-id")??"";
  const stamp=req.headers.get("svix-timestamp")??"";
  const signatures=req.headers.get("svix-signature")??"";
  if(!/^[A-Za-z0-9_-]{1,256}$/.test(eventId) || !/^\d{10}$/.test(stamp) ||
      signatures.length>4096 || !signatures) return empty(401);
  const reader=req.body.getReader();
  const raw=Buffer.alloc(maxBytes);
  let size=0;
  let fact:ResendFact;
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      if(size+value.length>maxBytes) { await reader.cancel(); return empty(413); }
      raw.set(value,size);
      size+=value.length;
    }
    const bytes=raw.subarray(0,size);
    const expected=createHmac("sha256",key).update(eventId+"."+stamp+".").update(bytes).digest();
    if(Math.abs(Date.now()/1000-Number(stamp))>300 || !signatures.split(" ").some(part=>
      /^v1,[A-Za-z0-9+/]{43}=$/.test(part) && timingSafeEqual(expected,Buffer.from(part.slice(3),"base64"))
    )) return empty(401);
    const payload=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if(typeof payload?.type!=="string") return empty(400);
    const kind=payload.type.slice(6);
    if(!payload.type.startsWith("email.") || !events.has(kind)) return empty(204);
    const receiptId=payload.data?.email_id;
    if(typeof receiptId!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(receiptId) ||
       typeof payload.created_at!=="string" || !Number.isFinite(Date.parse(payload.created_at))) return empty(400);
    fact={eventId,receiptId:receiptId.toLowerCase(),occurredAt:new Date(payload.created_at).toISOString(),
      kind:kind==="bounced" && payload.data?.bounce?.type==="Permanent"?"hard_bounce":kind};
  } catch { return empty(400); }
  finally { raw.fill(0); key.fill(0); }
  try { await store(fact); return empty(204); }
  catch { return empty(503); }
}
