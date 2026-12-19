import { redirect } from "next/navigation";
import { requireOwner, controlDb } from "@/lib/secure";
import { dashboard, purpose } from "@/lib/operations";
import { issueProof } from "../revocation-proof";
import { Disable } from "./disable";

export const dynamic="force-dynamic";

export default async function Operations() {
  const owner=await requireOwner(true);
  if (!owner?.mfaEnabled) redirect("/login");
  const scopes=await controlDb().begin(async tx=>{
    await tx`SET LOCAL statement_timeout='5s'`;
    const [row]=await tx`SELECT outpost_control_plane.dashboard(${owner.id},${owner.sessionId}) AS scopes`;
    return dashboard.parse(row?.scopes);
  }).catch(()=>null);
  const current=await requireOwner(true);
  if (!current?.mfaEnabled || current.id!==owner.id || current.sessionId!==owner.sessionId) redirect("/login");

  return <>
    <h1>Operations</h1>
    <p><a href="/admin/overview">Access overview</a> · <a href="/admin/operations">Refresh</a></p>
    {!scopes ? <p role="alert">Operations unavailable. Sign in again or check control-plane access.</p>
      : !scopes.length ? <p>No active application grants.</p> : scopes.map(s=>
        <article key={s.grant} style={{overflowWrap:"anywhere"}}>
          <h2>{s.application}</h2>
          <p>{s.tenant} · {s.environment}</p>
          <dl>
            <dt>Send tokens</dt><dd>{s.summary.tokens ?? "Unset"}</dd>
            <dt>Oldest due</dt><dd>{s.summary.age===null ? "None" : s.summary.age+" s"}</dd>
            {["queued","sending","sent","delivered","bounced","complained","failed","suppressed","expired"].map(state=>
              <div key={state} style={{display:"contents"}}><dt>{state}</dt><dd>{s.summary.states[state]??0}</dd></div>)}
          </dl>
          <h3>Provider bindings</h3><p>{s.summary.routes.join(", ")||"None"}</p>
          <h3>Verified policy domains</h3><p>{s.summary.domains.join(", ")||"None"}</p>
          <details><summary>Failed messages · oldest 10 by due time</summary>
            {s.summary.failures.map(id=><code key={id}>{id}</code>)}
          </details>
          <h3>Services</h3>
          {s.services.map(k=><article key={k.service_id}>
            <code>{k.service_id}</code>
            <p>{k.enabled?"Enabled":"Disabled"} · {k.keys} current keys · Expires {new Date(k.expires_at).toUTCString()}</p>
            {s.canDisable && k.enabled && <Disable grant={s.grant} service={k.service_id} revision={k.revision}
              proof={issueProof(current,purpose(s.grant,k.service_id,k.revision))}/>}
          </article>)}
          {s.services.length===50 && <p>Showing the first 50 services.</p>}
          <h3>Your latest disable requests</h3>
          {!s.audit.length && <p>None recorded.</p>}
          {s.audit.map((a,i)=><p key={i}>{new Date(a.occurred_at).toUTCString()} · {a.service_id} · {a.reason} · {a.outcome}</p>)}
        </article>)}
    {scopes?.length===50 && <p>Showing the first 50 application grants.</p>}
    <p><a href="/admin">Access controls</a></p>
  </>;
}
