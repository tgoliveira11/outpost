import {makePixel,postforgeProject} from "@/lib/open-pixel";
import {renderMcpHtml} from "../../../runtime/mail/render.mjs";
import {verifyAccount,withSource} from "@/lib/account-source";
import {pilotMode} from "@/lib/pilot";
import {z} from "zod";
import {controlDb} from "@/lib/secure";
import {confirmShowcase} from "@/lib/service-vault";
import {workerRequest,hash,success,deny} from "@/lib/showcase-worker";
import {projectSecret,verifyDelivery,showcaseProject,mcpProject} from "@/lib/project-envelope";
import {providerHeaders} from "../../../runtime/src/senders.ts";

export async function POST(req:Request) {
  try {
    const {id,binding,revision,payload}=z.strictObject({id:z.uuidv4(),binding:z.string().regex(/^[0-9a-f]{64}$/),
      revision:z.int().positive(),payload:z.base64().max(90000)}).parse(await workerRequest(req,"relay",true));
    const sql=controlDb();
    const bytes=Buffer.from(payload,"base64");
    const sealed=verifyDelivery(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)),id);
    bytes.fill(0);
    if(sealed.id!==id || !sealed.sender || !sealed.mail)return deny();
    const {to,subject,text}=sealed.mail;
    let html=sealed.namespace===mcpProject ? renderMcpHtml(subject,text) : sealed.mail.html;
    const lockSource=sealed.live || sealed.namespace===showcaseProject || sealed.namespace===mcpProject;
    if(!lockSource && !pilotMode() && await verifyAccount(sealed.namespace,sealed.stream,to)!==sealed.recipient)return deny();
    // Authenticate the envelope first. Check Vault and source concurrently.
    // Do not reserve a provider attempt until both have succeeded.
    const confirmed=Promise.resolve(confirmShowcase(binding,revision,hash(payload)))
      .then(()=>true,()=>false);
    // Budget from before eligibility acquisition. Leave the entire eight-second
    // provider timeout plus margin inside the 25-second source idle timeout.
    const deadline=performance.now()+14000;
    const deliver=async()=>{
    if(!await confirmed || performance.now()>=deadline)throw Error("Unconfirmed opening");
    const headers=providerHeaders(sealed.sender);
    const key=projectSecret(sealed.namespace,"RESEND_KEY");
    // Single-statement reservations commit implicitly. Only tracked messages
    // need a larger transaction so the digest and attempt commit together.
    const reserve=async(tx:typeof sql | import("postgres").TransactionSql)=>{
      const [row]=await tx`select project_mail.fence(${id},${binding},'reserve',null,null) as ticket`;
      if(row?.ticket?.namespace!==sealed.namespace || row.ticket.recipientMac!==sealed.recipient ||
         row.ticket.stream!==sealed.stream || row.ticket.expiry!==sealed.expiry)throw Error("Invalid reservation");
    };
    const project=sealed.namespace;
    if((project===showcaseProject || project===postforgeProject) && sealed.stream==="account" && html){
      await sql.begin(async tx=>{
        await reserve(tx);
        try {
          const pixel=makePixel(html!,project);
          await tx.savepoint(async sp=>{
            if(project===postforgeProject)
              await sp`select project_mail.track_prepare(${project}::text,${id},${binding},${pixel.digest})`;
            else await sp`select project_mail.track_prepare(${id},${binding},${pixel.digest})`;
          });
          html=pixel.html;
        } catch {
          // Only tracking is optional. A broken reservation transaction must still abort.
          await tx`select 1`;
        }
      });
    }else await reserve(sql);
    let receipt:string|null=null;
    try {
      if(performance.now()>=deadline)throw Error("Source window elapsed");
      const response=await fetch("https://api.resend.com/emails",{method:"POST",redirect:"error",cache:"no-store",
        signal:AbortSignal.timeout(8000),headers:{Authorization:"Bearer "+key,"Content-Type":"application/json",
          "Idempotency-Key":"outpost/"+sealed.namespace+"/"+id},body:JSON.stringify({to:[to],subject,html,text,...headers})});
      if(response.ok) receipt=z.uuid().parse((await response.json()).id);
    }finally{
      const [result]=await sql`select project_mail.fence(${id},${binding},'finish',null,${receipt}::uuid) as result`;
      if(result?.result?.accepted!==true)throw Error("Reconcile");
    }
    return receipt ? success({accepted:true}) : deny();
    };
    try {
      return await (lockSource?withSource(sealed.namespace,sealed.stream,sealed.mail,deliver):deliver());
    } finally {await confirmed}
  }catch{return deny()}
}
