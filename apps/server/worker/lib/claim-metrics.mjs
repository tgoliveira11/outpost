// Sample whole invocations, so counts and elapsed query time share a denominator.
export function claimMetrics(source,rate=Number(process.env.OUTPOST_CLAIM_SAMPLE),emit=console.info){
  if(!(rate>0 && rate<=1 && Math.random()<rate))
    return {query:(_name,run)=>run(),flush(){}};
  const counts={};
  return {
    async query(name,run){
      const group=counts[name]??={calls:0,empty:0,errors:0,ms:0};
      group.calls++;
      const start=performance.now();
      try {
        const rows=await run();
        if(name==="legacy"?!rows.length:!rows[0]?.lease)group.empty++;
        return rows;
      }catch(error){group.errors++;throw error}
      finally{group.ms+=Math.round(performance.now()-start)}
    },
    flush(){
      try{emit(JSON.stringify({event:"outpost.claim",source,rate,counts}))}catch{}
    }
  };
}
