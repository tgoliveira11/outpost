import {redirect} from "next/navigation";
import {controlDb,requireOwner} from "@/lib/secure";
import {managed,owned,showcase} from "@/lib/projects";

import {issueProof,validProof} from "../revocation-proof";
import {pilotMode,pilotRecipient} from "@/lib/pilot";

const purpose=(names:string[])=>"pilot/v1/"+names.join(",");
async function authorize(form:FormData){
  "use server";
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled || !pilotMode())redirect("/login");
  try {
    const names=(await owned(owner)).sort();
    if(names.length!==4 || !validProof(owner,purpose(names),String(form.get("proof"))))throw Error("Denied");
    const sql=controlDb();
    await sql.begin(async tx=>{
      for(const name of names){
        const mac=pilotRecipient(name,String(owner.email).trim().toLowerCase());
        await tx`select project_mail.authorize_pilot(${name},${owner.id},${owner.sessionId},${mac})`;
      }
    });
  } catch {redirect("/admin/projects?pilot=unavailable")}
  redirect("/admin/projects?pilot=authorized");
}

export default async function Projects({searchParams}:{searchParams:Promise<{pilot?:string}>}) {
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled) redirect("/login");
  const registered=await owned(owner).catch(()=>null);
  const projects=[...(managed(showcase)?[showcase]:[]),...(registered??[])];
  const status=(await searchParams).pilot;
  const active=pilotMode() && registered?.length===4 &&
    (await controlDb()`select project_mail.pilot_active(${owner.id},${owner.sessionId}) as live`)[0]?.live===true;
  return <>
    <h1>Mail projects</h1>
    <p>Production · Select an assigned project. Issuing a key does not activate delivery.</p>
    {!registered && <p role="alert">Project directory unavailable. Reload before making changes.</p>}
    {pilotMode() && registered?.length===4 && <section>
      <h2>Owner delivery pilot</h2>
      <p>One fixed test per project to your verified administrator address. The window lasts 30 minutes and cannot be renewed here. The original showcase is excluded.</p>
      <p>{registered.sort().join(", ")}</p>
      {active ? <p role="status">Pilot authorized</p> :
        <form action={authorize}>
          <input type="hidden" name="proof" value={issueProof(owner,purpose(registered))}/>
          <button>Authorize four delivery tests</button>
        </form>}
      {status==="unavailable" && <p role="alert">Pilot unavailable. Check the session and approval record before retrying.</p>}
    </section>}
    {projects.map(project=><article key={project}>
      <h2>{project}</h2>
      <a href={"/admin/machine-keys?project="+project}>Machine keys</a> ·{" "}
      <a href={"/admin/senders?project="+project}>Senders</a>
    </article>)}
    <a href="/admin">Server access</a>
  </>;
}
