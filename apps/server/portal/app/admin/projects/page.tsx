import {postforgeProject,type PixelProject} from "@/lib/open-pixel";
import {notFound,redirect,unstable_rethrow} from "next/navigation";
import {controlDb,requireOwner} from "@/lib/secure";
import {hosted,managed,owned,showcase} from "@/lib/projects";
import {projectKeyId} from "@/lib/provision";
import {projectSecret,showcaseProject,mcpProject} from "@/lib/project-envelope";
import {sourceUrl,verifyAccount} from "@/lib/account-source";
import {issueProof,validProof} from "../revocation-proof";
import {channels,fields,operations,projectName} from "./input";

type Project={
  slug:string;revision:number;origins:string[];domains:string[];streams:string[];
  limit:number;keyId:string|null;eventSources:boolean;cutover:boolean;
  state:"draft"|"live"|"active"|"stopped";settings:{defaultFrom?:{email:string}};
};
async function session(){
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled)redirect("/login");
  if(!hosted())notFound();
  return owner;
}
type Owner=Awaited<ReturnType<typeof session>>;
const path="/admin/projects";
const link=(ns:string)=>path+"?project="+ns;
const purpose=(action:string,ns:string,rev:number)=>JSON.stringify(["project/v1",action,action==="create"?"":ns,rev]);
async function run(owner:Owner,ns:string,action:string,revision=0,patch:object={}){
  const [row]=await controlDb()`select project_mail.admin(${ns},${owner.id}::uuid,${owner.sessionId}::uuid,
    ${revision}::int,${action},${JSON.stringify(patch)}::text::jsonb) as project`;
  if(row?.project?.slug!==ns)throw Error("Unavailable");
  return row.project as Project;
}
function ready(ns:string){
  try { if(ns!==mcpProject)sourceUrl(ns);projectSecret(ns,"RESEND_KEY");return process.env.PROJECT_MAIL==="enabled"; }
  catch {return false}
}
async function update(form:FormData){
  "use server";
  const owner=await session();
  const action=operations.parse(form.get("action"));
  const parsed=projectName.safeParse(form.get("project"));
  if(!parsed.success)redirect(path+"?error=name");
  const ns=parsed.data;
  const rev=Number(form.get("revision"));
  const back=action==="create"?path+"?":link(ns)+"&";
  if(!Number.isSafeInteger(rev)||!validProof(owner,purpose(action,ns,rev),String(form.get("proof"))))
    redirect(back+"error=expired");
  try {
    if(action!=="create" && !(await owned(owner)).includes(ns))notFound();
    const patch:Record<string,unknown>=fields(action,form);
    if(ns===mcpProject){
      if(action==="release" || (action==="domain" && patch.domain!=="mail.tgoliveira11.tech") ||
        (["create","settings"].includes(action) && patch.origin!=="https://outpost.tgoliveira11.tech"))throw Error("Invalid MCP binding");
    }
    if(action==="bind")patch.keyId=projectKeyId(ns);
    if(["canary","resume","release","cutover"].includes(action)&&!ready(ns))throw Error("Unavailable");
    if(action==="canary")patch.mac=await verifyAccount(ns,"account",owner.email);
    await run(owner,ns,action,rev,patch);
  } catch(e){unstable_rethrow(e);redirect(back+"error=denied")}
  redirect(link(ns)+"&saved="+action);
}
type OpenRow={id:string;createdAt:string;deliveredAt:string|null;openedAt:string|null};
function timestamp(value:string|null){
  return value?<time dateTime={value}>{new Date(value).toISOString().slice(0,19).replace("T"," ")}</time>:"—";
}
async function OpenReport({owner,project}:{owner:Owner;project:PixelProject}){
  const sql=controlDb();
  const rows=await (project===postforgeProject
    ? sql`select project_mail.track_report(${project}::text,${owner.id}::uuid,${owner.sessionId}::uuid) as report`
    : sql`select project_mail.track_report(${owner.id}::uuid,${owner.sessionId}::uuid) as report`)
    .then(result=>result[0]?.report as OpenRow[]).catch(()=>null);
  return <article className="opens">
    <h2>Showcase opens</h2>
    <p>Last 10 tracked messages within 30 days · UTC. Delivery comes from Resend. Outpost records the first image request. Image proxies can load it automatically and blocked images can prevent detection.</p>
    {!Array.isArray(rows)?<p role="alert">Tracking report unavailable. Reload with a fresh MFA session.</p>:
      !rows.length?<p>No tracked messages yet.</p>:
      <div className="report-scroll"><table><thead><tr><th>Message</th><th>Queued</th><th>Delivered</th><th>First open</th></tr></thead>
      <tbody>{rows.map(row=><tr key={row.id}><td><abbr title={row.id}>{row.id.slice(0,8)}</abbr></td>
        <td>{timestamp(row.createdAt)}</td><td>{timestamp(row.deliveredAt)}</td><td>{timestamp(row.openedAt)}</td></tr>)}</tbody>
      </table></div>}
    <a href={link(project)}>Refresh events</a>
  </article>;
}
function links(ns:string){
  return <nav><a href={"/admin/machine-keys?project="+ns}>Machine keys</a>
    <a href={"/admin/senders?project="+ns}>Senders</a></nav>;
}
export default async function Projects({searchParams}:{searchParams:Promise<{project?:string;error?:string;saved?:string}>}){
  const owner=await session();
  const query=await searchParams;
  const names=await owned(owner);
  if(query.project&&!names.includes(query.project))notFound();
  const projects=await Promise.all(names.sort().map(name=>run(owner,name,"read")));
  const current=projects.find(p=>p.slug===query.project);
  const legacy=managed(showcase)&&!projects.some(p=>p.cutover);
  function controls(action:typeof operations.options[number],label:string,children?:React.ReactNode){
    const ns=current?.slug??"",rev=current?.revision??0;
    return <form action={update}>
      <input type="hidden" name="action" value={action}/>
      {current&&<input type="hidden" name="project" value={ns}/>}
      <input type="hidden" name="revision" value={rev}/>
      <input type="hidden" name="proof" value={issueProof(owner,purpose(action,ns,rev))}/>
      {children}<button>{label}</button>
    </form>;
  }
  const p=current;
  return <div className="projects">
    <a href={p?path:"/admin"}>← {p?"Mail projects":"Server access"}</a>
    <h1>{p?.slug??"Mail projects"}</h1>
    <p>Production · {p?"Revision "+p.revision+" · "+p.state:"Manage delivery and project access."}</p>
    {query.error&&<p role="alert">{query.error==="expired"?"Form expired. Reload and try again.":query.error==="name"?"Choose a valid, unreserved project ID.":"No change saved. Check the current revision, credentials, sender, pending mail and account eligibility. Sign in again if MFA expired."}</p>}
    {query.saved&&<p role="status">Project updated.</p>}
    {!p?<><div className="cards">{projects.map(item=><article key={item.slug}>
      <small>{item.state} · {item.limit}/hour</small>
      <h2><a href={link(item.slug)}>{item.slug}</a></h2>
      {item.settings?.defaultFrom?.email??"Sender pending"}{links(item.slug)}
    </article>)}{legacy&&<article><small>Original publisher</small><h2>{showcase}</h2>{links(showcase)}</article>}</div>
    <details><summary>Create project</summary>
      {controls("create","Create draft",<>
        <label>Permanent project ID<input name="project" required pattern="[a-z][a-z0-9\-]{2,47}" placeholder="example-app"/></label>
        <label>Application origin<input required type="url" name="origin" placeholder="https://example.com"/></label>
      </>)}
    </details></>:<div className="cards" key={p.revision}>
      {(p.slug===showcaseProject || p.slug===postforgeProject)&&<OpenReport owner={owner} project={p.slug}/>}
      <article><h2>Credentials</h2>
        <p>{p.keyId?"Encryption key bound":"Ask the operator to prepare and verify the recovery copy, then publish the Server and Broker keys."}</p>
        {p.keyId?<code>{p.keyId}</code>:controls("bind","Bind recovered key")}
        <p>{ready(p.slug)?"Source and sending credentials configured.":"Source or sending configuration pending."}</p>
        {links(p.slug)}
      </article>
      <article><h2>Sending domains</h2>
        <p>In <a href="https://resend.com/domains" target="_blank" rel="noreferrer">Resend</a>, add the exact domain, publish its sending DNS records and verify it. Ask the operator to register the verified domain for this project and configure its sending key.</p>
        <p>{p.domains.join(", ")||"No domains assigned"}</p>
        {controls("domain","Assign registered domain",<label>Verified domain<input name="domain" required placeholder="mail.example.com"/></label>)}
      </article>
      <article><h2>Delivery settings</h2>
        {controls("settings","Save settings",<>
          <label>Application origin<input type="url" required name="origin" defaultValue={p.origins[0]}/></label>
          {p.origins.slice(1).map(url=><small key={url}>Additional allowed link · {url}</small>)}
          <label>Messages per hour<input type="number" min={1} max={p.state==="active"?6:10000} required name="limit" defaultValue={p.limit}/></label>
          <fieldset><legend>Permitted messages</legend>
          <input type="hidden" name="stream" value="account"/>Account (required)
          {p.eventSources&&(p.state==="live"||p.state==="stopped")&&channels.slice(1).map(c=><label key={c}><input type="checkbox" name="stream" value={c} defaultChecked={p.streams.includes(c)}/>{c}</label>)}
          </fieldset>
        </>)}
      </article>
      <article><h2>Delivery access</h2>
        {p.slug===mcpProject&&<p>Local MCP · Only your verified Server account can receive Outpost HTML mail with a plain-text alternative from mcp@mail.tgoliveira11.tech. Keep this project in account-only mode. Store the machine key in the trusted host, outside prompts and tool arguments.</p>}
        <p>Activation requires a sender, a valid machine key and a recovered encryption key. The canary checks your verified account and allows up to six messages per hour.</p>
        {p.state==="draft"&&controls("canary","Authorize account canary")}
        {p.state==="active"&&p.slug!==mcpProject&&controls("release","Authorize full delivery · 30/hour")}
        {p.state==="stopped"?controls("resume","Resume previous access"):p.state!=="draft"&&controls("stop","Suspend delivery")}
        {p.slug===showcaseProject&&<><p>Coordinate the publisher switch with the operator. Stop and drain delivery before rollback.</p>
        {p.cutover?(p.state==="stopped"?controls("rollback","Return domain to original publisher"):"Domain transferred"):p.state==="live"&&controls("cutover","Transfer showcase domain")}</>}
      </article>
    </div>}
  </div>;
}
