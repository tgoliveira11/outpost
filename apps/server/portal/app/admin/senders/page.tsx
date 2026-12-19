import { redirect } from "next/navigation";
import { requireOwner, controlDb } from "@/lib/secure";
import { managed } from "@/lib/machine-keys";
import { issueProof, validProof } from "../revocation-proof";
import { address, domain, resolveSender, type SenderPolicy } from "../../../runtime/src/senders.ts";

const purpose="outpost:sender-policy:v1";
async function policy(form?:FormData) {
  const owner=await requireOwner(true);
  if(!managed() || !owner?.mfaEnabled) redirect("/login");
  let patch:SenderPolicy|null=null;
  if(form) {
    if(!validProof(owner,purpose,String(form.get("proof")))) throw Error("Expired session");
    const name=String(form.get("name")??"").trim();
    patch={domains:form.getAll("domain").map(domain),custom:form.has("custom"),replies:form.has("replies"),
      defaultFrom:address({email:form.get("email"),...(name?{name}:{})})};
    resolveSender(patch,{});
  }
  const sql=controlDb();
  const result=await sql.begin(async tx=>{
    await tx`select set_config('outpost.showcase_service_id',${process.env.SHOWCASE_SERVICE_ID!},true)`;
    const [row]=await tx`select outpost_control_plane.senders(${owner.id},${owner.sessionId},
      ${Number(form?.get("revision")??0)},${patch?JSON.stringify(patch):null}::jsonb) as config`;
    return row!.config as {project:string;revision:number;available:string[];policy:SenderPolicy};
  });
  return {...result,proof:issueProof(owner,purpose)};
}

async function save(form:FormData) {
  "use server";
  try { await policy(form); } catch { redirect("/admin/senders?error=1"); }
  redirect("/admin/senders?saved=1");
}

export default async function Page({searchParams}:{searchParams:Promise<{saved?:string;error?:string}>}) {
  const {project,revision,available,policy:p,proof}=await policy();
  const params=await searchParams;
  return <>
    <h1>Senders</h1>
    <p>{project} · Production · Revision {revision}</p>
    {params.error && <p role="alert">Could not save. Check the address, sign in again and reload the current revision.</p>}
    {params.saved && <p role="status">Sender policy saved.</p>}
    <form action={save}>
      <input type="hidden" name="proof" value={proof}/>
      <input type="hidden" name="revision" value={revision}/>
      <fieldset><legend>Authorized domains</legend>
        {available.map(d=><label key={d}><input type="checkbox" name="domain" value={d} defaultChecked={p.domains.includes(d)}/>{d}</label>)}
        <p>Only verified domains assigned to this project are available. Subdomains require separate verification.</p>
      </fieldset>
      <label>Default display name<input name="name" maxLength={64} defaultValue={p.defaultFrom.name}/></label>
      <label>Default email<input name="email" required type="email" defaultValue={p.defaultFrom.email}/></label>
      <label><input type="checkbox" name="custom" defaultChecked={p.custom}/>Allow custom From</label>
      <label><input type="checkbox" name="replies" defaultChecked={p.replies}/>Allow Reply-To on authorized domains</label>
      <button type="submit">Save sender policy</button>
    </form>
    <a href="/admin">Server access</a>
  </>;
}
