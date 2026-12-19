import { redirect } from "next/navigation";
import { controlDb, requireOwner } from "@/lib/secure";
import { listRevocable } from "@/lib/revocation";
import { vaultStatus } from "@/lib/service-vault";
import { storageStatus } from "../../../runtime/src/seal.mjs";

export const dynamic = "force-dynamic";

export default async function Overview() {
  const owner = await requireOwner(true);
  if (!owner?.mfaEnabled) redirect("/login");

  const [sessions, keys, vault] = await Promise.all([
    controlDb()`
      SELECT count(*)::int AS active,
             count(*) FILTER (WHERE id = ${owner.sessionId})::int AS current_count
        FROM public.account_sessions
       WHERE user_id = ${owner.id} AND revoked_at IS NULL AND expires_at > clock_timestamp()
    `,
    listRevocable(owner).catch(() => null),
    vaultStatus(owner).catch(() => null),
  ]);

  // A slow upstream call may outlive the session that started the read.
  const current = await requireOwner(true);
  if (!current?.mfaEnabled || current.id !== owner.id || current.sessionId !== owner.sessionId ||
      sessions[0]?.current_count !== 1) redirect("/login");

  const observed = new Date();
  return <>
    <h1>Access overview</h1>
    <p>Owner account · Read only</p>
    <h2>Sign-in and keys</h2>
    <dl>
      <dt>Active account sessions</dt><dd>{sessions[0].active}</dd>
      <dt>Current session</dt><dd>MFA verified</dd>
      <dt>Keys eligible for G2 revocation</dt><dd>{keys?.length ?? "Unavailable"}</dd>
      <dt>Vault passkeys</dt><dd>{vault?.enrolled ?? "Unavailable"}</dd>
    </dl>
    <h2>Message controls</h2>
    <dl>
      <dt>Storage encryption</dt><dd>{storageStatus() === "ml-kem-768" ? "ML-KEM-768" : "Blocked"}</dd>
      <dt>Worker access</dt><dd>{vault ? (vault.authorized ? "Authorized" : "Blocked") : "Unavailable"}</dd>
      <dt>Vault delivery</dt><dd>{vault?.delivery === false ? "Disabled" : "Unavailable"}</dd>
    </dl>
    <p>Account sessions include sign-ins without dashboard access. The key count covers only the original revocation exercise.</p>
    <p>Checked <time dateTime={observed.toISOString()}>{observed.toUTCString()}</time></p>
    <a href="/admin/overview">Refresh</a> · <a href="/admin">Access controls</a>
  </>;
}
