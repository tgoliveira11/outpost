import {verifyAccount} from "@/lib/account-source";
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

async function startAccount(form:FormData){
  "use server";
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled || process.env.PROJECT_MAIL!=="enabled")redirect("/login");
  const release=form.get("mode")==="release";
  const stop=form.get("mode")==="stop";
  const ns=String(form.get("project"));
  try {
    if(!(await owned(owner)).includes(ns)||!validProof(owner,(release?"release/v1/":stop?"stop/v1/":"account/v1/")+ns,String(form.get("proof"))))throw Error("Denied");
    if(release)await controlDb()`select project_mail.release_accounts(${ns},${owner.id},${owner.sessionId})`;
    else if(stop)await controlDb()`select project_mail.stop_canary(${ns},${owner.id},${owner.sessionId})`;
    else {
      const mac=await verifyAccount(ns,"account",owner.email);
      await controlDb()`select project_mail.start_canary(${ns},${owner.id},${owner.sessionId},${mac})`;
    }
  }catch{redirect("/admin/projects?pilot=denied")}
  redirect(release?"/admin/projects?pilot=live":stop?"/admin/projects?pilot=stopped":"/admin/projects?pilot=started");
}

export default async function Projects({searchParams}:{searchParams:Promise<{pilot?:string}>}) {
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled) redirect("/login");
  const registered=await owned(owner).catch(()=>null);
  const projects=[...(managed(showcase)?[showcase]:[]),...(registered??[])];
  const status=(await searchParams).pilot;
  const states=new Map<string,string>();
  if(process.env.PROJECT_MAIL==="enabled"){
    for(const ns of registered??[]){
      const rows=await controlDb()`select project_mail.canary_state(${ns},${owner.id},${owner.sessionId}) as state`.catch(()=>[]);
      states.set(ns,rows[0]?.state??"unavailable");
    }
  }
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
    {status==="stopped" && <p role="status">Account canary stopped</p>}
    {status==="live" && <p role="status">Full delivery authorized</p>}
    {status==="started" && <p role="status">Account canary authorized</p>}
    {status==="denied" && <p role="alert">Account canary unavailable. Check enrollment and MFA.</p>}
    {projects.map(project=><article key={project}>
      <h2>{project}</h2>
      {states.has(project) && <p>Account canary · {states.get(project)}</p>}
      {states.get(project)==="ready" && <form action={startAccount}>
        <p>Only your verified account can receive new account messages. Limit of six per hour including recent tests.</p>
        <input type="hidden" name="proof" value={issueProof(owner,"account/v1/"+project)}/>
        <input type="hidden" name="project" value={project}/>
        <button>Authorize account canary for {project}</button>
      </form>}
      {states.get(project)==="active" && <form action={startAccount}>
        <input type="hidden" name="proof" value={issueProof(owner,"release/v1/"+project)}/>
        <input type="hidden" name="mode" value="release"/>
        <input type="hidden" name="project" value={project}/>
        <p>Allow eligible recipients at up to 60 messages per hour. Only configured streams are accepted.</p>
        <button>Authorize full delivery for {project}</button>
      </form>}
      {["active","live"].includes(states.get(project)??"") && <form action={startAccount}>
        <input type="hidden" name="proof" value={issueProof(owner,"stop/v1/"+project)}/>
        <input type="hidden" name="mode" value="stop"/>
        <input type="hidden" name="project" value={project}/>
        <button>Stop delivery for {project}</button>
      </form>}
      <a href={"/admin/machine-keys?project="+project}>Machine keys</a> ·{" "}
      <a href={"/admin/senders?project="+project}>Senders</a>
    </article>)}
    <a href="/admin">Server access</a>
  </>;
}
