import {transaction, type Identity, type Pool} from "./transaction.ts";

const states = ["queued","sending","sent","delivered","failed","bounced","complained","suppressed","expired"] as const;
const ledger = [...states,"total","attempts","commands","suppressions","receipts","redacted","unresolved"] as const;
const fields = [...ledger,"observedMs","oldestDueSeconds","authDueSeconds","staleLeases","criticalFailures",
  "terminal15m","failed15m","overdueHolds","purgeLag"] as const;
type Snapshot = Readonly<Record<typeof fields[number],number>>;

function snapshot(input: unknown): Snapshot {
  const values = input as Snapshot;
  if (!input || typeof input !== "object" || Object.keys(input).length !== fields.length ||
      !fields.every(k => Object.hasOwn(input,k) && Number.isSafeInteger(values[k]) && values[k]>=0) ||
      !values.observedMs || states.reduce((sum,k)=>sum+values[k],0)!==values.total ||
      values.failed15m>values.terminal15m || values.unresolved>values.failed)
    throw Error("Invalid operations snapshot");
  return Object.freeze(Object.fromEntries(fields.map(k=>[k, values[k]]))) as Snapshot;
}

// Use a trusted, authorized identity. Never accept a namespace from a dashboard query.
export async function readOperations(pool: Pool, identity: Identity) {
  return transaction(pool,"admin",identity,async db=>{
    const {rows:[row]}=await db.query("SELECT op.operations_snapshot() AS snapshot");
    return snapshot(row?.snapshot);
  });
}

export function operationalAlerts(input: unknown, history?: {
  lastHeartbeatMs: number; previous: unknown;
}) {
  const s=snapshot(input);
  const alerts:string[]=[];
  if (s.authDueSeconds>15) alerts.push("auth_backlog");
  if (s.oldestDueSeconds>75) alerts.push("queue_backlog");
  if (s.staleLeases) alerts.push("lease_expired");
  if (s.criticalFailures) alerts.push("critical_dlq");
  if (s.failed15m*100>s.terminal15m) alerts.push("dlq_rate");
  if (s.overdueHolds) alerts.push("reconciliation_overdue");
  if (s.purgeLag) alerts.push("purge_overdue");
  if (history) {
    const prior=snapshot(history.previous);
    if (prior.observedMs>=s.observedMs || !Number.isSafeInteger(history.lastHeartbeatMs) ||
        history.lastHeartbeatMs<=0 || history.lastHeartbeatMs>s.observedMs) throw Error("Invalid observation order");
    if (s.observedMs-history.lastHeartbeatMs>=120000) alerts.push("scheduler_stale");
    if (prior.unresolved<s.unresolved) alerts.push("reconciliation_growth");
  }
  return alerts;
}

// Compare fenced snapshots of the same namespace. Count equality cannot establish row identity.
export function recoveryCheck(before: unknown, after: unknown, times: {
  incidentMs:number; restorePointMs:number; readyMs:number;
}) {
  const a=snapshot(before), b=snapshot(after);
  const {incidentMs,restorePointMs,readyMs}=times;
  if (![incidentMs,restorePointMs,readyMs].every(t=>Number.isSafeInteger(t)&&t>0) ||
      restorePointMs>incidentMs || readyMs<incidentMs || b.observedMs<a.observedMs)
    throw Error("Invalid recovery clock");
  const rpoMs=incidentMs-restorePointMs, rtoMs=readyMs-incidentMs;
  return Object.freeze({
    rpoMs,rtoMs,withinTimeTargets:rpoMs<=300000 && rtoMs<=3600000,
    discrepancies:ledger.filter(k=>a[k]!==b[k]),
    pendingReview:b.unresolved+b.sending, dispatchAllowed:false as const,
  });
}

// Feed only real first attempts, in observation order, using database timestamps.
// The p95 decision uses exact counts at the limit without retaining raw samples.
export function firstAttemptMonitor(lane: "auth" | "standard") {
  const limitMs=lane==="auth"?15000:75000;
  const fiveMinutes=300000;
  let start=-1, count=0, late=0, priorBreach=false;
  return function observe(committedMs:number, scheduledMs:number, firstAttemptMs:number) {
    if (![committedMs,scheduledMs,firstAttemptMs].every(t=>Number.isSafeInteger(t)&&t>0) ||
        Math.max(committedMs,scheduledMs)>firstAttemptMs) throw Error("Invalid attempt clock");
    const bucket=Math.floor(firstAttemptMs/fiveMinutes)*fiveMinutes;
    if (bucket<start) throw Error("Out-of-order attempt window");
    let closed;
    if (bucket!==start) {
      if (count) {
        const breach=late*20>count;
        closed={start,count,late,breach,alert:priorBreach&&breach};
        priorBreach=breach && bucket-start===fiveMinutes;
      }
      start=bucket;
      count=0;
      late=0;
    }
    count++;
    if (firstAttemptMs-Math.max(committedMs,scheduledMs)>limitMs) late++;
    return closed;
  };
}
