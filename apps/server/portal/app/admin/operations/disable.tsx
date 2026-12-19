"use client";
import { useState } from "react";

export function Disable({proof,...scope}:{proof:string;grant:string;service:string;revision:string}) {
  const [notice,setNotice]=useState("");
  if (notice) return <p role="status">{notice} <a href="/admin/operations">Refresh</a></p>;
  return <details>
    <summary>Disable service</summary>
    <form onSubmit={async event=>{
      event.preventDefault();
      const reason=new FormData(event.currentTarget).get("reason");
      setNotice("Checking permission…");
      const response=await fetch("/api/control/disable",{
        method:"POST",redirect:"error",cache:"no-store",
        headers:{"Content-Type":"application/json","X-Outpost-CSRF":proof},
        body:JSON.stringify({...scope,confirmed:true,reason})
      }).catch(()=>null);
      setNotice(response?.status===204 ? "Service disabled." : response?.status===409 ?
        "Stale revision. No change applied." : "Outcome unknown. Verify the audit before retrying.");
    }}>
      <label>Reason <select name="reason" required defaultValue="">
        <option value="">Select a reason</option><option value="incident">Incident</option>
        <option value="retirement">Retirement</option><option value="policy_change">Policy change</option>
      </select></label>
      <label><input type="checkbox" required style={{width:"auto"}}/> I confirm that disabling this service invalidates all its current bindings.</label>
      <button type="submit">Confirm disable</button>
    </form>
  </details>;
}
