import type { EmailProvider } from "@tgoliveira/secure-auth/email";
import type { createClient } from "../client/dist/index.js";
import { createHmac, randomUUID } from "node:crypto";

type Mail = Parameters<EmailProvider["send"]>[0];
type Intent = { occurrence:string; namespace:string; senderId:string; expiresAt:string };
type Attempt = { revision:string; messageId:string; fence:string; deadline:number };
type Query = Intent & { nonce:string; mac:string; attempt?:Attempt };
type Decision = { nonce:string; revision:string; ceiling:number; permitUntil?:number };
type Resolver = (phase:"resolve"|"consume", query:Query)=>Promise<Decision|null>;

function command({senderId,expiresAt}: Intent, {to,subject,html,text}: Mail) {
  return { kind:"raw" as const, senderId,expiresAt,to,subject,html,text };
}

export function remoteEmail(client: Pick<ReturnType<typeof createClient>,"sendMessage">,
  intent:Intent, now = Date.now): EmailProvider {
  const snapshot = {...intent};
  return {async send(mail) {
    if (!(Date.parse(snapshot.expiresAt)>now())) throw new Error("expired");
    await client.sendMessage(command(snapshot,mail),{idempotencyKey:snapshot.occurrence});
  }};
}

function fingerprint(key: Buffer, intent: Intent, mail: Mail) {
  return createHmac("sha256",key).update("auth-occurrence:v1\0")
    .update(JSON.stringify([intent.namespace,intent.occurrence,command(intent,mail)])).digest("base64url");
}

// A synthetic single binding. Mutations are synchronous within one event loop.
export function host(namespace:string,senderId:string,key:Buffer,now=Date.now) {
  type Entry = { revision:string; generation:number; recipientRef:string; purpose:string;
    mac:string; expiry:number; active:boolean };
  const ledger = new Map<string,Entry>();
  const generations = new Map<string,number>();
  const consumed = new Set<string>();
  const permits = new Map<string,{query:string;until:number;used:boolean}>();
  function current(id:string) {
    const row = ledger.get(id);
    if (row?.active && row.expiry>now() &&
        generations.get(JSON.stringify([row.recipientRef,row.purpose]))===row.generation) return row;
  }
  const resolve: Resolver = async (phase,q) => {
    const row = current(q.occurrence);
    if (!row || row.mac!==q.mac || q.namespace!==namespace || q.senderId!==senderId ||
        Date.parse(q.expiresAt)!==row.expiry) return null;
    const reply = {nonce:q.nonce,revision:row.revision,ceiling:row.expiry};
    const a = q.attempt;
    if (!a) return phase==="resolve" ? reply : null;
    if (consumed.has(q.occurrence) || row.revision!==a.revision || !a.messageId || !a.fence || !(a.deadline>now())) return null;
    const id = JSON.stringify([q.occurrence,a.messageId,a.fence]);
    const saved = permits.get(id);
    if (phase==="resolve") {
      if (saved) return null;
      const until = Math.min(row.expiry,now()+5000,a.deadline);
      permits.set(id,{query:JSON.stringify(q),until,used:false});
      return {...reply,permitUntil:until};
    }
    if (!saved || saved.used || saved.until<=now() || saved.query!==JSON.stringify(q)) return null;
    saved.used=true;
    consumed.add(q.occurrence);
    return {...reply,permitUntil:saved.until};
  };
  return {
    issue(recipientRef:string,purpose:string,expiry:number,mail:Mail) {
      const group = JSON.stringify([recipientRef,purpose]);
      const generation = (generations.get(group)??0)+1;
      const intent = Object.freeze({namespace,senderId,expiresAt:new Date(expiry).toISOString(),occurrence:randomUUID()});
      ledger.set(intent.occurrence,{revision:randomUUID(),generation,recipientRef,purpose,
        mac:fingerprint(key,intent,mail),expiry,active:true});
      generations.set(group,generation);
      return intent;
    },
    unlink() { for (const row of ledger.values()) row.active=false; },
    valid:(id:string)=>!!current(id), resolve
  };
}

export function gate(namespace:string,senderId:string,key:Buffer,resolve:Resolver,now=Date.now) {
  async function ask(phase:"resolve"|"consume", q:Query) {
    let timer:NodeJS.Timeout|undefined;
    const start = performance.now();
    try {
      const result = await Promise.race([resolve(phase,structuredClone(q)),
        new Promise<never>((_,reject)=>{timer=setTimeout(reject,1000);})]);
      if (performance.now()-start>1000) throw new Error();
      if (!result || result.nonce!==q.nonce || !result.revision ||
          !(result.ceiling>=Date.parse(q.expiresAt)) || !(Date.parse(q.expiresAt)>now())) return null;
      if (q.attempt && (result.revision!==q.attempt.revision ||
          !(Number(result.permitUntil)>now()) || !(q.attempt.deadline>now()))) return null;
      return result;
    } catch { throw new Error("unavailable"); }
    finally { clearTimeout(timer); }
  }
  function query(intent:Intent,mail:Mail,attempt?:Attempt):Query {
    return {namespace,senderId,occurrence:intent.occurrence,expiresAt:intent.expiresAt,
      mac:fingerprint(key,intent,mail),nonce:randomUUID(),attempt};
  }
  return {
    async admit(intent:Intent,mail:Mail) {
      if (intent.namespace!==namespace || intent.senderId!==senderId) return null;
      return (await ask("resolve",query(intent,mail)))?.revision ?? null;
    },
    async dispatch(intent:Intent,mail:Mail,attempt:Attempt,
      route:{protocol:string;verified:boolean},send:()=>Promise<void>) {
      if (route.verified!==true || !["TLSv1.3","TLSv1.2"].includes(route.protocol) ||
          intent.namespace!==namespace || intent.senderId!==senderId) return "suppressed";
      const q=query(intent,mail,{...attempt});
      try {
        const permit=await ask("resolve",q);
        if (!permit || !await ask("consume",q) || !(permit.permitUntil!>now()))
          return Date.parse(intent.expiresAt)<=now() ? "expired" : "suppressed";
      } catch { return "held"; }
      try { await send(); return "sent"; }
      catch { return "unknown"; }
    }
  };
}
