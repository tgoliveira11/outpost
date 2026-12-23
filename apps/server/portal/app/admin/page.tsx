import { hosted } from "@/lib/projects";
import { enabled } from "@/lib/showcase-host";
import { storageStatus } from "../../runtime/src/seal.mjs";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/secure";
import { listRevocable } from "@/lib/revocation";
import { Enroll, Logout } from "./security";
import { RevocableKey } from "./revocable-key";
import { issueProof } from "./revocation-proof";

import { vaultPurpose, vaultStatus } from "@/lib/service-vault";
import { ServiceVault } from "./service-vault";

export default async function Admin() {
  const owner = await requireOwner(false);
  if (!owner) redirect("/login");
  if (!owner.mfaEnabled) return <Enroll />;
  const verified = await requireOwner(true);
  if (!verified?.mfaEnabled) redirect("/login");
  const keys = await listRevocable(verified).catch(() => null);
  const vault = await vaultStatus(verified).catch(() => null);
  return <>
    <h1>Server access</h1>
    <p>Your email and second factor are verified.</p>
    <a href="/admin/overview">View access overview</a> · <a href="/admin/operations">Operations</a>
    <nav><a href="/admin/passkeys">Manage sign-in passkeys</a></nav>
    <dl>
      <dt>General messaging</dt><dd>Disabled</dd>
      <dt>Showcase admission</dt><dd>{enabled()?"Configured":"Disabled"}</dd>
      <dt>Message storage</dt><dd>{storageStatus() === "ml-kem-768" ? "ML-KEM-768" : "Blocked"}</dd>
      <dt>Machine key issuance</dt><dd>{hosted()?"Project scoped":"Disabled"}</dd>
    </dl>
    <a href="/admin/projects">Manage mail projects, keys and senders</a> · <a href="/admin/mcp-clients">Manage MCP clients</a>
    <ServiceVault initial={vault} proof={issueProof(verified, vaultPurpose)} />
    <h2>G2 validation keys</h2>
    {!keys ? <p role="alert">Key list unavailable. <a href="/admin">Reload</a></p>
      : keys.length === 0 ? <p>No keys are eligible for revocation.</p>
      : keys.map(({ id, expiresAt }) => <RevocableKey key={id} id={id}
          expiresAt={expiresAt} proof={issueProof(verified, id)} />)}
    <Logout />
  </>;
}
