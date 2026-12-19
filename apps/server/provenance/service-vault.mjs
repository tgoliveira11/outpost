import assert from "node:assert/strict";
const portal = "https://outpost-server.vercel.app";
const vault = "https://outpost-key-broker.vercel.app";
const checks = [
  [portal+"/api/vault/health","GET",200],
  ["https://outpost-worker.vercel.app/api/health","GET",200],
  [vault+"/api/control","GET",405],
  [vault+"/api/workload","GET",405],
  [vault+"/api/control","POST",401],
  [vault+"/api/workload","POST",401],
  [portal+"/api/control/vault","POST",403]
];
await Promise.all(checks.map(async ([url,method,expected])=>{
  const res = await fetch(url,{method,headers:{"Content-Type":"application/json"},redirect:"error",
    signal:AbortSignal.timeout(25000)});
  console.log(method,url,res.status);
  if (res.status!==expected) {process.exitCode=1;return;}
  if (expected===200) {
    assert.match(res.headers.get("cache-control")||"",/no-store/);
    assert.deepEqual(await res.json(),{verified:true,delivery:false});
  }
}));
