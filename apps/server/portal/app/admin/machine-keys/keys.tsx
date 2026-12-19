"use client";
import {useState,useEffect} from "react";

type Row={id:string;expiresAt:string|null;revokedAt:string|null};
type Result={keys:Row[];canIssue:boolean;secret?:string;created?:string};
async function request(project:string,proof:string,body:object):Promise<Result>{
  const result=await fetch("/api/control/machine-keys",{method:"POST",cache:"no-store",
    redirect:"error",headers:{"Content-Type":"application/json","X-Outpost-CSRF":proof,"X-Outpost-Project":project},
    body:JSON.stringify(body)});
  if (!result.ok) throw Error("Unavailable");
  return result.json();
}
export function Keys({project,proof}:{project:string;proof:string}){
  const [data,setData]=useState<Result>();
  const [neverExpires,setNeverExpires]=useState(false);
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let live=true;
    request(project,proof,{action:"list"}).then(d=>{if(live)setData(d)},()=>{if(live)setFailed(true)});
    return ()=>{live=false};
  },[proof,project]);
  function dismiss(){setData(d=>d && {keys:d.keys,canIssue:d.canIssue})}
  useEffect(()=>{
    if(!data?.secret) return;
    const timeout=window.setTimeout(dismiss,60000);
    window.addEventListener("pagehide",dismiss);
    return ()=>{window.clearTimeout(timeout);window.removeEventListener("pagehide",dismiss)};
  },[data?.secret]);
  async function change(action:"issue"|"rotate"|"revoke",id?:string){
    const question=action==="issue"?"Issue a production credential for "+project+"?":
      action==="rotate"?"Rotate "+id+"? The old key will expire within one hour.":
      "Revoke "+id+" now? The deployed client may stop sending.";
    const permanent=action!=="revoke" && neverExpires;
    if(busy || !window.confirm(question+(permanent?" The new key will never expire. Revoke or rotate it manually.":""))) return;
    setBusy(true);
    setNeverExpires(false);
    try{setData(await request(project,proof,{action,id,confirmed:true,...(permanent?{neverExpires:true}:{})}))}
    catch{setFailed(true)}
    finally{setBusy(false)}
  }
  if(failed) return <p role="alert">Could not confirm key status. <a href={"/admin/machine-keys?project="+project}>Reload</a> and reconcile before retrying.</p>;
  if(!data) return <p>Loading keys…</p>;
  if(data.secret) return <>
    <h2>Save this key now</h2>
    <p>Shown once for 60 seconds. Set {project==="outpost-showcase"?"OUTPOST_SHOWCASE_SEND_KEY":"OUTPOST_SERVER_KEY"} as a sensitive production secret on {project} and redeploy the client. Verify acceptance before revoking any previous key.</p>
    <code>{data.secret}</code>
    <button onClick={dismiss}>Dismiss secret</button>
  </>;
  const active=(k:Row)=>!k.revokedAt && (k.expiresAt===null || Date.parse(k.expiresAt)>Date.now());
  const count=data.keys.filter(active).length;
  return <div className="mcp">
    <p>New keys expire in 30 days by default. Rotation leaves up to one hour to update the client. Changing keys here does not update Vercel.</p>
    {data.canIssue && count<=1 && <>
      <label>New key lifetime{" "}
        <select disabled={busy} value={neverExpires?"never":"30"} onChange={e=>setNeverExpires(e.target.value==="never")}>
          <option value="30">30 days</option>
          <option value="never">Never expires</option>
        </select>
      </label>
      {neverExpires && <p role="alert">A leaked key could be used indefinitely. Rotate or revoke it manually.</p>}
    </>}
    {!data.canIssue ? <p>Issuance disabled.</p> : count===0 ?
      <button disabled={busy} onClick={()=>change("issue")}>Issue key</button> : null}
    {!data.keys.length && <p>No keys found.</p>}
    {data.keys.map(k=><article key={k.id}>
      <h2>{k.revokedAt?"Revoked":active(k)?"Active":"Expired"}</h2>
      <code>{k.id}</code>
      <p>{k.revokedAt?"Revoked "+k.revokedAt:k.expiresAt===null?"Never expires":"Expires "+k.expiresAt}</p>
      {active(k) && <>
        {data.canIssue && count===1 && <button disabled={busy} onClick={()=>change("rotate",k.id)}>Rotate key</button>}
        <p><button disabled={busy} onClick={()=>change("revoke",k.id)}>Revoke key</button></p>
      </>}
    </article>)}
  </div>;
}
