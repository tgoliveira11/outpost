import { notFound, redirect } from "next/navigation";
import { requireOwner } from "@/lib/secure";
import { purpose } from "@/lib/machine-keys";
import { allowed, showcase, slug } from "@/lib/projects";
import { issueProof } from "../revocation-proof";
import { Keys } from "./keys";

export default async function Page({searchParams}:{searchParams:Promise<{project?:string|string[]}>}) {
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled) redirect("/login");
  const {project:selected}=await searchParams;
  if(!selected)redirect("/admin/projects");
  const project=slug.safeParse(selected);
  if(!project.success || !await allowed(owner,project.data)) notFound();
  return <>
    <h1>Machine keys</h1>
    <p><strong>{project.data}</strong> · Production</p>
    <p>Only <strong>messages:send</strong> for {project.data===showcase?"the invited publisher’s account emails":"this project’s authorized mail"}. This grant provides no MCP or administrator access.</p>
    <Keys key={project.data} project={project.data} proof={issueProof(owner,purpose(project.data))}/>
    <nav><a href="/admin/projects">Mail projects</a> · <a href="/admin">Server access</a></nav>
  </>;
}
