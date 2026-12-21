// Sensitivity analysis, USD per 30 days. No credentials or API calls.
const round=x=>+x.toFixed(5);
const demandHours=Number(process.argv[2]??8.4891);
const extra=Number(process.argv[3]??0); // extra monthly CPU, RAM, transfer, logs, minimums
const idleSeconds=Number(process.argv[4]??300);
if(!(idleSeconds>=0&&Number.isFinite(idleSeconds)&&demandHours>=0&&demandHours<=24&&Number.isFinite(extra)))throw Error("Invalid scenario");
for(const n of [0,174,1742]){
 const messagesPerDay=n/30;
 // Assume unclustered incremental demand outside the other applications' hours.
 const hours=Math.min(24,demandHours+messagesPerDay*(idleSeconds+10)/3600);
 const db=hours*.25*30*.106;
 const base=24*.25*30*.106;
 const removedCronFee=43200*.60/1e6;
 const queueOps=4*n+3*Math.ceil(n*.1);
 const callbacks=n+Math.ceil(n*.1);
 const delta=queueOps*.96/1e6+callbacks*.60/1e6;
 console.log({n,hours:round(hours),base,db:round(db),removedCronFee,queueOps,callbacks,
   queueAndCalls:round(delta),saving:round(base-db-delta-extra)});
}
