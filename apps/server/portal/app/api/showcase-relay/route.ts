import {z} from "zod";
import {controlDb} from "@/lib/secure";
import {confirmShowcase} from "@/lib/service-vault";
import {workerRequest,hash,success,deny} from "@/lib/showcase-worker";
import {readNotice} from "../../../runtime/src/showcase-mail.ts";
import {providerHeaders,showcaseCredential} from "../../../runtime/src/senders.ts";
import {render} from "../../../runtime/mail/render.mjs";

export async function POST(req:Request) {
  try {
    const {id,binding,revision,payload}=z.strictObject({id:z.uuidv4(),binding:z.string().regex(/^[0-9a-f]{64}$/),
      revision:z.int().positive(),payload:z.base64().max(1536)}).parse(await workerRequest(req,"relay"));
    const to=process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase();
    if(!to || !z.email().safeParse(to).success) return deny();
    const bytes=Buffer.from(payload,"base64");
    const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    bytes.fill(0);
    const {format,to:recipient,...snapshot}=JSON.parse(raw);
    const {from,replyTo,...intent}=snapshot;
    if(recipient!==to || JSON.stringify({format,to,...snapshot})!==raw) return deny();
    const legacy=format==="showcase-mail-v1" && from===undefined && replyTo===undefined;
    if(!legacy && format!=="showcase-mail-v2") return deny();
    const sender=legacy?{email:"server@mail.tgoliveira11.tech"}:from;
    const delivery=providerHeaders({from:sender,replyTo});
    const key=process.env[showcaseCredential(sender)]?.trim();
    if(!key) return deny();
    const manual=JSON.stringify(intent)==='{"kind":"validation"}';
    if(!manual) readNotice(Buffer.from(JSON.stringify(intent)));
    const mail=render(intent);
    const sql=controlDb();
    await confirmShowcase(binding,revision,hash(payload));
    const [permit]=await sql`select outpost_leases.showcase_reserve(${id},${binding},${manual}) as ok`;
    if(permit?.ok!==true) return deny();
    let receipt:string|null=null;
    try {
      const response=await fetch("https://api.resend.com/emails",{method:"POST",redirect:"error",cache:"no-store",
        signal:AbortSignal.timeout(8000),headers:{Authorization:"Bearer "+key,"Content-Type":"application/json",
          "Idempotency-Key":"outpost-showcase/"+id},body:JSON.stringify({to:[to],...mail,...delivery})});
      if(response.ok) receipt=z.uuid().parse((await response.json()).id);
    } finally {
      const [result]=await sql`select outpost_leases.showcase_finish(${id},${binding},${receipt}::uuid) as ok`;
      if(result?.ok!==true) throw Error("Reconcile");
    }
    return receipt ? success({accepted:true}) : deny();
  } catch {return deny()}
}
