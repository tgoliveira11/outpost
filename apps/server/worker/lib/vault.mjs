import { createHash, randomUUID } from "node:crypto";
import { getVercelOidcToken } from "@vercel/oidc";

const broker = "https://outpost-key-broker.vercel.app";
const keyId = "v1-c07f9e0f291df77ed5d199fcc88d91747a4ea679aeac318fa22c8b2c3f2cdd5b";
const hash = value => createHash("sha256").update(value).digest("hex");

async function call(body,route="workload") {
  if (process.env.VERCEL_ENV !== "production") throw Error("Worker disabled");
  const raw = JSON.stringify(body);
  const token = await getVercelOidcToken({
    audience: broker+"/"+route, jti:hash(raw), signal:AbortSignal.timeout(6000)
  });
  const response = await fetch(broker+"/api/"+route,{
    method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000),
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:raw
  });
  if (route !== "workload") {
    if (response.status !== 401) throw Error("Expected isolation");
    return;
  }
  if (!response.ok) throw Error("Worker denied");
  const result = await response.json();
  if (result.delivery !== false) throw Error("Unexpected release");
  return result;
}

export async function health() {
  const [result] = await Promise.all([
    call({action:"health"}),call({action:"health"},"control"),call({action:"public-key"},"public-key")
  ]);
  if (result.verified !== true) throw Error("Unverified");
  return {verified:true,delivery:false};
}

// Internal only. The future consumer must verify live lease and suppression first.
// A policy decision cannot grant access to message plaintext in this release.
export async function inspectClaim({namespace,id,generation,fence,leaseUntil,snapshotDigest}) {
  if (![namespace,id].every(v=>typeof v==="string" && v.length) ||
      !Number.isSafeInteger(generation) || generation<1 || !/^[1-9]\d*$/.test(String(fence)) ||
      !Number.isSafeInteger(leaseUntil) || leaseUntil<=Date.now() || !/^[a-f0-9]{64}$/.test(snapshotDigest))
    throw Error("Invalid claim");
  const action = "open-for-delivery";
  const binding = hash(JSON.stringify([namespace,id,"body",generation,String(fence),leaseUntil,snapshotDigest,keyId,action]));
  const result = await call({action,keyId,binding,nonce:randomUUID()});
  return {authorized:result.authorized===true, delivery:false};
}
