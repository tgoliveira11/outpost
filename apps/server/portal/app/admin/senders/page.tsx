import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { requireOwner, controlDb } from "@/lib/secure";
import { allowed, showcase, slug } from "@/lib/projects";
import { issueProof, validProof } from "../revocation-proof";
import {senderUpdate,senderErrors} from "./policy";
import type { SenderPolicy } from "../../../runtime/src/senders.ts";

const purpose=(ns:string)=>"outpost:sender-policy:v2:"+ns;
async function policy(ns:string,form?:FormData) {
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled) redirect("/login");
  if(!await allowed(owner,ns)) notFound();
  let update:string|null=null;
  if(form) {
    if(!validProof(owner,purpose(ns),String(form.get("proof")))) redirect("/admin/senders?project="+ns+"&error=expired");
    try {
      update=senderUpdate(form);
      if(ns==="outpost-mcp"){
        const policy=JSON.parse(update);
        if(policy.defaultFrom.email!=="mcp@mail.tgoliveira11.tech"||policy.custom||policy.replies||
          policy.domains.length!==1||policy.domains[0]!=="mail.tgoliveira11.tech")throw Error("Invalid sender policy");
      }
    }
    catch { redirect("/admin/senders?project="+ns+"&error=invalid"); }
  }
  const sql=controlDb();
  const result=await sql.begin(async tx=>{
    const expected=Number(form?.get("revision")??0);
    if(ns===showcase) await tx`select set_config('outpost.showcase_service_id',${process.env.SHOWCASE_SERVICE_ID!},true)`;
    const [row]=ns===showcase
      ? await tx`select outpost_control_plane.senders(${owner.id},${owner.sessionId},
        ${expected},${update}::text::jsonb) as config`
      : await tx`select project_mail.configure(${ns},${owner.id},${owner.sessionId},
        ${expected},${update}::text::jsonb) as config`;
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
  try { await policy(ns.data,form); } catch (error) {
    unstable_rethrow(error);
    const reason=error instanceof Error && error.message==="Invalid sender policy" ? "conflict" : "database";
    redirect(location+"&error="+reason);
  }
  redirect(location+"&saved=1");
}

export default async function Page({searchParams}:{searchParams:Promise<{saved?:string;error?:string;project?:string|string[]}>}) {
  const params=await searchParams;
  if(!params.project)redirect("/admin/projects");
  const ns=slug.safeParse(params.project);
  if(!ns.success) notFound();
  const {project,revision,available,policy:p,proof}=await policy(ns.data);
  return <>
    <h1>Senders</h1>
    <p>{project} · Production · Revision {revision}</p>
    {params.error && <p role="alert">{Object.hasOwn(senderErrors,params.error) ? senderErrors[params.error as keyof typeof senderErrors] : senderErrors.database}</p>}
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
      <label>Default email<input name="email" required type="email" readOnly={project==="outpost-mcp"} defaultValue={project==="outpost-mcp"?"mcp@mail.tgoliveira11.tech":p.defaultFrom?.email}/></label>
      <label><input type="checkbox" disabled={project==="outpost-mcp"} name="custom" defaultChecked={p.custom}/>Allow custom From</label>
      <label><input type="checkbox" disabled={project==="outpost-mcp"} name="replies" defaultChecked={p.replies}/>Allow Reply-To on authorized domains</label>
      <button type="submit">Save sender policy</button>
    </form>
    <a href="/admin/projects">Mail projects</a> · <a href="/admin">Server access</a>
  </>;
}
