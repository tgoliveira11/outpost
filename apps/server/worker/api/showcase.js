import {claimMetrics} from "../lib/claim-metrics.mjs";
import {timingSafeEqual} from "node:crypto";
import postgres from "postgres";
import {openForRelay,verifyWake,warmVault} from "../lib/vault.mjs";

let pool;
function allowed(header,secret) {
  if(!/^[a-f0-9]{64}$/.test(secret??"") || !/^Bearer [a-f0-9]{64}$/.test(header??"")) return false;
  return timingSafeEqual(Buffer.from(header),Buffer.from("Bearer "+secret));
}
export default async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  const scheduled=req.method==="GET" && allowed(req.headers.authorization,process.env.CRON_SECRET);
  const manual=req.method==="POST" && allowed(req.headers.authorization,process.env.SHOWCASE_OPERATOR_SECRET)
    && req.headers["content-type"]==="application/json" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(req.body?.id);
  const wake=req.method==="POST" && !manual && process.env.PROJECT_MAIL==="enabled" &&
    req.headers["content-type"]==="application/json";
  if(process.env.VERCEL_ENV!=="production" || process.env.OUTPOST_SHOWCASE_MAIL!=="enabled" ||
    req.headers.origin || req.url.includes("?") || !(scheduled || manual || wake)) return res.status(403).end();
  if(wake){
    try {await verifyWake(req.body,req.headers.authorization)}
    catch {return res.status(403).end()}
  }
  const stats=claimMetrics(scheduled?"cron":manual?"manual":req.body.warm?"warm":"wake");
  let sql;
  try {
    const retired=scheduled && process.env.PROJECT_MAIL==="enabled" &&
      process.env.OUTPOST_LEGACY_QUEUE==="disabled-and-drained";
    // Short-lived operator attestation. Invalid or expired configuration
    // automatically restores polling, including after a forgotten pilot.
    const until=Date.parse(process.env.OUTPOST_GUARDS_VERIFIED_UNTIL??"");
    const start=Date.parse(process.env.OUTPOST_GUARDS_VERIFIED_AT??"");
    if(retired && process.env.OUTPOST_CRON_MODE==="guarded" &&
       start<=Date.now() && until>Date.now() && until-start<=8*86400000)return res.status(204).end();
    const url=new URL(process.env.SHOWCASE_WORKER_DATABASE_URL);
    if(url.username!=="outpost_mail_worker" || !url.hostname.endsWith(".neon.tech") ||
      url.pathname!=="/outpost_server" || !url.password) throw Error("Unavailable");
    url.search="";
    sql=pool??=postgres(url.href,{ssl:"verify-full",idle_timeout:90,max:2,prepare:true,connect_timeout:5,onnotice:()=>{}});
    if(wake && req.body.warm===true){
      await Promise.all([sql`select 1`,warmVault()]);
      return res.status(204).end();
    }
    if(wake){
      const [item]=await stats.query("project",()=>sql`select project_mail.claim() as lease`);
      if(item?.lease) await openForRelay(item.lease,true,req.body.hint);
      return res.status(204).end();
    }
    const [row]=retired?[]:await stats.query("legacy",()=>sql`select * from outpost_leases.showcase_claim(${manual?req.body.id:null})`);
    if(scheduled && process.env.PROJECT_MAIL==="enabled"){
      const started=Date.now();
      // Opt-in only. NULL can mean a suppression, so keep normal fanout
      // unless delayed recovery of the next FIFO row is acceptable.
      const compact=process.env.OUTPOST_CRON_MODE==="compact";
      const probe=compact && !row;
      const first=probe?(await stats.query("project",()=>sql`select project_mail.claim() as lease`))[0]?.lease:null;
      const results=await Promise.allSettled([
        ...(row?[openForRelay(row)]:[]),
        ...Array.from({length:probe&&!first?0:3},async(_,lane)=>{
          for(let i=0;i<4 && Date.now()-started<20000;i++){
            const [item]=first && !lane && !i?[{lease:first}]:await stats.query("project",()=>sql`select project_mail.claim() as lease`);
            if(!item?.lease) break;
            await openForRelay(item.lease,true);
          }
        })
      ]);
      if(results.some(r=>r.status==="rejected"))throw Error("Reconcile project delivery");
      return res.status(204).end();
    }
    if(!row) return res.status(manual?409:204).end();
    await openForRelay(row);
    return res.status(200).json({accepted:true});
  } catch {return res.status(503).end()} finally {stats.flush()}
}
