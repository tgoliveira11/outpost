import {redirect} from "next/navigation";
import {requireOwner} from "@/lib/secure";
import {managed,owned,showcase} from "@/lib/projects";

export default async function Projects() {
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled) redirect("/login");
  const registered=await owned(owner).catch(()=>null);
  const projects=[...(managed(showcase)?[showcase]:[]),...(registered??[])];
  return <>
    <h1>Mail projects</h1>
    <p>Production · Select an assigned project. Issuing a key does not activate delivery.</p>
    {!registered && <p role="alert">Project directory unavailable. Reload before making changes.</p>}
    {projects.map(project=><article key={project}>
      <h2>{project}</h2>
      <a href={"/admin/machine-keys?project="+project}>Machine keys</a> ·{" "}
      <a href={"/admin/senders?project="+project}>Senders</a>
    </article>)}
    <a href="/admin">Server access</a>
  </>;
}
