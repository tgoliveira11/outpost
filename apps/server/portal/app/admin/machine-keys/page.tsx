import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/secure";
import { managed, purpose } from "@/lib/machine-keys";
import { issueProof } from "../revocation-proof";
import { Keys } from "./keys";

export default async function Page() {
  const owner=await requireOwner(true);
  if(!owner?.mfaEnabled) redirect("/login");
  return <>
    <h1>Machine keys</h1>
    <p><strong>outpost-showcase</strong> · Production</p>
    <p>Only <strong>messages:send</strong> for the invited publisher’s account emails. This grant provides no MCP or administrator access.</p>
    {managed()? <Keys proof={issueProof(owner,purpose)}/> : <p>No configured project grant.</p>}
    <nav><a href="/admin">Server access</a></nav>
  </>;
}
