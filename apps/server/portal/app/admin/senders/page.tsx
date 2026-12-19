import { notFound, redirect } from "next/navigation";
import { requireOwner, controlDb } from "@/lib/secure";
import { allowed, showcase, slug } from "@/lib/projects";
import { issueProof, validProof } from "../revocation-proof";
import { address, domain, resolveSender, type SenderPolicy } from "../../../runtime/src/senders.ts";

const purpose=(ns:string)=>"outpost:sender-policy:v2:"+ns;
async function policy(ns:string,form?:FormData) {
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled) redirect("/login");
  if(!await allowed(owner,ns)) notFound();
  let patch:SenderPolicy|null=null;
  if(form) {
    if(!validProof(owner,purpose(ns),String(form.get("proof")))) throw Error("Expired session");
    const name=String(form.get("name")??"").trim();
    patch={domains:form.getAll("domain").map(domain),custom:form.has("custom"),replies:form.has("replies"),
      defaultFrom:address({email:form.get("email"),...(name?{name}:{})})};
    resolveSender(patch,{});
  }
  const sql=controlDb();
  const result=await sql.begin(async tx=>{
    const expected=Number(form?.get("revision")??0);
    const update=patch?JSON.stringify(patch):null;
    if(ns===showcase) await tx`select set_config('outpost.showcase_service_id',${process.env.SHOWCASE_SERVICE_ID!},true)`;
    const [row]=ns===showcase
      ? await tx`select outpost_control_plane.senders(${owner.id},${owner.sessionId},
        ${expected},${update}::jsonb) as config`
      : await tx`select project_mail.configure(${ns},${owner.id},${owner.sessionId},
        ${expected},${update}::jsonb) as config`;
    if(row?.config?.project!==ns) throw Error("Unavailable");
    return row!.config as {project:string;revision:number;available:string[];policy:SenderPolicy};
  });
  return {...result,proof:issueProof(owner,purpose(ns))};
}

async function save(form:FormData) {
  "use server";
  const ns=slug.safeParse(form.get("project"));
  if(!ns.success) notFound();
  const location="/admin/senders?project="+ns.data;
  try { await policy(ns.data,form); } catch { redirect(location+"&error=1"); }
  redirect(location+"&saved=1");
}

export default async function Page({searchParams}:{searchParams:Promise<{saved?:string;error?:string;project?:string|string[]}>}) {
  const params=await searchParams;
  const ns=slug.safeParse(params.project??showcase);
  if(!ns.success) notFound();
  const {project,revision,available,policy:p,proof}=await policy(ns.data);
  return <>
    <h1>Senders</h1>
    <p>{project} · Production · Revision {revision}</p>
    {params.error && <p role="alert">Could not save. Check the address, sign in again and reload the current revision.</p>}
    {params.saved && <p role="status">Sender policy saved.</p>}
    <form action={save} key={project+":"+revision}>
      <input type="hidden" name="project" value={project}/>
      <input type="hidden" name="proof" value={proof}/>
      <input type="hidden" name="revision" value={revision}/>
      <fieldset><legend>Authorized domains</legend>
        {(available??[]).map(d=><label key={d}><input type="checkbox" name="domain" value={d} defaultChecked={p.domains?.includes(d)}/>{d}</label>)}
        <p>Only verified domains assigned to this project are available. Subdomains require separate verification.</p>
      </fieldset>
      <label>Default display name<input name="name" maxLength={64} defaultValue={p.defaultFrom?.name}/></label>
      <label>Default email<input name="email" required type="email" defaultValue={p.defaultFrom?.email}/></label>
      <label><input type="checkbox" name="custom" defaultChecked={p.custom}/>Allow custom From</label>
      <label><input type="checkbox" name="replies" defaultChecked={p.replies}/>Allow Reply-To on authorized domains</label>
      <button type="submit">Save sender policy</button>
    </form>
    <a href="/admin/projects">Mail projects</a> · <a href="/admin">Server access</a>
  </>;
}
