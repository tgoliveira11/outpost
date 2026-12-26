async function test(){
  const log=document.querySelector("pre");
  const check=ok=>{if(!ok)throw Error("Unexpected result")};
  const call=async (side,op,expected,tag)=>{
    const r=await fetch("/api/"+side,{method:"POST",headers:{"Content-Type":"application/json","X-Check":"NAMESPACE_UUID"},body:JSON.stringify({op,tag})});
    check(r.ok);
    const {value,region,instance,ms}=await r.json();
    const outcome=value.state||value;
    log.textContent= [log.textContent.slice(-270),"\n"].join("")+[side,instance.slice(0,12),region,op,outcome,ms].join(" ");
    check(region && (!expected || expected===outcome));
    return {instance,outcome,tag:value.tag};
  };
  const [a,b]=await Promise.all(["a","b"].map(s=>call(s,"identity","ready")));
  check(a.instance!==b.instance);
  await call("a","init","created");
  try {
    const original=await call("b","read","pending");
    await call("a","denied","denied");
    await call("a","original","written",original.tag);
    const edit=await call("b","read","original");
    await call("b","edited","written",edit.tag);
    const race=await call("a","read","edited");
    await call("a","direct","edited");
    await call("b","recover","edited");
    await call("b","persistent","fallback");
    const results=await Promise.allSettled([call("a","raceA",null,race.tag),call("b","raceB",null,race.tag)]);
    const [x,y]=results.map(r=>r.value);
    check(x.instance!==y.instance && [x.outcome,y.outcome].sort().join()==="conflict,written");
    const last=await call("b","read",x.outcome==="written"?"raceA":"raceB");
    await call("a","withdrawn","written",last.tag);
    await call("b","read","withdrawn");
    await call("b","checkRemoved","withdrawn");
    await call("b","stale","conflict",last.tag);
    await call("a","read","withdrawn");
  }finally{
    await call("a","remove","deleted");
    await call("b","missing","absent");
  }
  log.textContent+="\nPASS";
}
document.querySelector("button").onclick=e=>{e.target.disabled=true;test().catch(()=>document.querySelector("pre").textContent+="\nFAIL")};
