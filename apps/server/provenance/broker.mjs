// The pinned Server performs the authenticated SPKI comparison internally.
import assert from "node:assert/strict";
const origin = "https://outpost-key-broker.vercel.app";
for (const [method,status] of [["GET",405],["HEAD",405],["POST",401]]) {
  const res = await fetch(origin+"/api/public-key",{method,redirect:"error",signal:AbortSignal.timeout(15000)});
  assert.equal(res.status,status);
  assert.equal(await res.text(),"");
}
const res = await fetch("https://outpost-server.vercel.app/api/vault/health",{
  redirect:"error",signal:AbortSignal.timeout(25000)
});
assert.equal(res.status,200);
assert.deepEqual(await res.json(),{verified:true,delivery:false});
console.log("PASS anonymous key denial and Server-mediated pin verification");
