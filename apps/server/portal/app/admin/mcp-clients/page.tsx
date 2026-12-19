import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/secure";
import { mcpEnabled, mcpPurpose } from "@/lib/mcp-control";
import { issueProof } from "../revocation-proof";
import { Clients } from "./clients";

export default async function Page() {
  const owner = await requireOwner(true);
  if (!owner?.mfaEnabled) redirect("/login");
  return <>
    <h1>MCP clients</h1>
    {mcpEnabled() ? <Clients proof={issueProof(owner, mcpPurpose)} />
      : <p>Machine credentials are disabled pending activation.</p>}
    <nav><a href="/admin">Server access</a></nav>
  </>;
}
