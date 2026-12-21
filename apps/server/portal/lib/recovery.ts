import type {TransactionSql} from "postgres";

// A receipt must attest durable delivery, never just local buffering.
export type Schedule=(id:string,delaySeconds:number)=>Promise<{messageId:string|null}>;
export type State="busy"|"pending"|"done";
export async function armRecovery(sql:TransactionSql,id:string,schedule:Schedule){
  await sql`select set_config('idle_in_transaction_session_timeout','2s',true),
    pg_advisory_xact_lock(hashtextextended('watch:'||${id}::text,0))`;
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    const receipt=await Promise.race([schedule(id,10),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error("Recovery unavailable")),1200);
    })]);
    if(!receipt?.messageId)throw Error("Recovery unavailable");
  }finally{clearTimeout(timer)}
}

// Only the trusted consumer can call this. A pending row is not permission
// to open it. The existing Worker alone claims, verifies and fences delivery.
export async function checkRecovery(id:string,read:(id:string)=>Promise<State>,
  wake:()=>Promise<void>,shadow=false){
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))
    throw Error("Invalid guard");
  const state=await read(id);
  if(shadow)return state;
  if(state==="done")return state;
  if(state==="pending"){
    await wake();
    if(await read(id)==="done")return "done";
  }
  // Throw to withhold acknowledgement. A null claim might be a suppression,
  // another lease or a race. Never drop a guard on HTTP success alone.
  throw Error("Recovery pending");
}
