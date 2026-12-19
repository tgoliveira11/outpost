import { createHash, randomUUID } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getVercelOidcToken } from "@vercel/oidc";

const broker = "https://outpost-key-broker.vercel.app";
const keyId = "v1-c07f9e0f291df77ed5d199fcc88d91747a4ea679aeac318fa22c8b2c3f2cdd5b";
const hash = value => createHash("sha256").update(value).digest("hex");

async function prepare(body,route="workload") {
  if (process.env.VERCEL_ENV !== "production") throw Error("Worker disabled");
  const raw = JSON.stringify(body);
  const token = await getVercelOidcToken({
    audience: broker+"/"+route, jti:hash(raw), signal:AbortSignal.timeout(6000)
  });
  return () => fetch(broker+"/api/"+route,{
    method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000),
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:raw
  });
}

async function call(body,route="workload") {
  const response = await (await prepare(body,route))();
  if (route !== "workload") {
    if (response.status !== 401) throw Error("Expected isolation");
    return;
  }
  if (!response.ok) throw Error("Worker denied");
  const result = await response.json();
  if (result.delivery !== false) throw Error("Unexpected release");
  return result;
}

export async function warmVault(){
  const result=await call({action:"health"});
  check(result.verified===true);
}

export async function health() {
  const [result] = await Promise.all([
    call({action:"health"}),call({action:"health"},"control"),call({action:"public-key"},"public-key")
  ]);
  if (result.verified !== true) throw Error("Unverified");
  return {verified:true,delivery:false};
}

const issuer = "https://oidc.vercel.com/tgoliveira11";
const jwks = createRemoteJWKSet(new URL(issuer+"/.well-known/jwks"),{timeoutDuration:4000});
const audience = broker+"/claim";
const subject = "owner:tgoliveira11:project:outpost-server:environment:production";
const check = ok => { if (!ok) throw Error("Decision denied"); };
const exact = (obj,fields) => obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === fields.length && fields.every(k=>Object.hasOwn(obj,k));

async function authenticate(body) {
  const deployment = process.env.SERVER_DEPLOYMENT_ID;
  check(process.env.VERCEL_ENV === "production" && /^dpl_[\w-]+$/.test(deployment) &&
    exact(body,["claim","proof"]));
  const {claim,proof} = body;
  const now = Date.now();
  check(exact(claim,["purpose","binding","expires","revision","keyId","exercise"]) &&
    claim.purpose === "message-policy" && claim.keyId === keyId && typeof claim.exercise === "boolean" &&
    typeof claim.binding === "string" && /^[a-f0-9]{64}$/.test(claim.binding) &&
    Number.isSafeInteger(claim.revision) && claim.revision >= 0 &&
    Number.isSafeInteger(claim.expires) && claim.expires > now && claim.expires <= now+90000 &&
    typeof proof === "string" && /^[\w.-]{64,8192}$/.test(proof));
  await verifyServerProof(claim,proof,audience,deployment);
}

export async function verifyWake(body,header) {
  const deployment=process.env.SERVER_DEPLOYMENT_ID;
  const target="https://outpost-worker.vercel.app/api/showcase";
  check(process.env.VERCEL_ENV==="production" && /^dpl_[\w-]+$/.test(deployment) &&
    (exact(body,["expires"]) || (exact(body,["expires","warm"]) && body.warm===true) || (exact(body,["expires","hint"]) &&
      typeof body.hint==="string" && /^[a-z0-9.-]{1,160}$/.test(body.hint))) && Number.isSafeInteger(body.expires) &&
    body.expires>Date.now() && body.expires<=Date.now()+20000 &&
    typeof header==="string" && /^Bearer [\w.-]{64,8192}$/.test(header));
  await verifyServerProof(body,header.slice(7),target,deployment);
}

async function verifyServerProof(claim,proof,audience,deployment) {
  const {payload:p} = await jwtVerify(proof,jwks,{
    issuer,audience,subject,algorithms:["RS256"],requiredClaims:["iat","exp","jti","deployment_id"]
  });
  check(p.aud === audience && p.owner === "tgoliveira11" && p.owner_id === "team_cYOYC1tM91CEhDC1x56dgL1y" &&
    p.project === "outpost-server" && p.project_id === "prj_0zkKIErG8DPoqUAqwQsy564kKST3" &&
    p.deployment_id === deployment && p.environment === "production" && !p.custom_environment_id &&
    p.jti === hash(JSON.stringify(claim)) && p.iat <= Date.now()/1000+5 &&
    p.exp > p.iat && p.exp-p.iat <= 7200 && p.exp*1000 >= claim.expires && Date.now() < claim.expires);
}

async function expectConflict(response,reason) {
  check(response?.status === 409);
  const result = await response.json();
  check(exact(result,["reason"]) && result.reason === reason);
}

export async function decide(body) {
  await authenticate(body);
  const {claim,proof} = body;
  const issue = () => prepare({action:"decide",claim,proof,nonce:randomUUID()});
  const send = await issue();
  const results = claim.exercise ? await Promise.all([send(),send()]) : [await send()];
  const accepted = results.find(r=>r.status===200);
  check(accepted);
  const result = await accepted.json();
  check(exact(result,["revision","authorized","delivery"]) && result.revision === claim.revision &&
    typeof result.authorized === "boolean" && result.delivery === false);
  if (claim.exercise) {
    await expectConflict(results.find(r=>r!==accepted),"request");
    await expectConflict(await (await issue())(),"lease");
  }
  check(Date.now() < claim.expires);
  return {
    revision:claim.revision,authorized:result.authorized,delivery:false,
    ...(claim.exercise ? {exactReplay:"denied",freshNonce:"denied"} : {})
  };
}

// The Broker verifies the Server proof against the active deployment before
// releasing any payload. The relay independently verifies this Worker.
export async function openForRelay(row,project=false,hint=undefined) {
  const route=project?"project-":"showcase-";
  const expected=project?JSON.parse(row.snapshot).keyId:keyId;
  if(project)check(row.namespace && row.namespace!=="outpost-showcase" && expected!==keyId);
  const {id,binding,snapshot}=row, expires=Number(row.expires);
  const snapshotDigest=hash(snapshot);
  const live=()=>Number.isSafeInteger(expires) && expires>Date.now()+10000 && expires<=Date.now()+90000;
  check(live() && Buffer.byteLength(snapshot)<=(project?140000:16384));
  const {claim,proof}=await server(route+"claim",{id,binding,snapshotDigest,expires,hint});
  check(claim.purpose===route+"open" && claim.id===id && claim.binding===binding &&
    claim.namespace===(project?row.namespace:"outpost-showcase") && claim.expires===expires && claim.keyId===expected &&
    claim.snapshotDigest===snapshotDigest && live());
  const response=await (await prepare({action:"open",nonce:randomUUID(),claim,proof,snapshot}))();
  check(response.status===200);
  const result=await response.json();
  check(result.authorized===true && result.delivery===true && result.revision===claim.revision &&
    result.keyId===expected && result.expires===expires && result.binding===binding &&
    result.snapshotDigest===snapshotDigest && typeof result.payload==="string" &&
    result.payload.length<=(project?90000:1536) && live());
  const receipt=await server(route+"relay",{id,binding,revision:claim.revision,payload:result.payload});
  check(receipt.accepted===true);
}
async function server(route,body) {
  const audience="https://outpost-server.vercel.app/api/"+route;
  const raw=JSON.stringify(body);
  const token=await getVercelOidcToken({audience,jti:hash(raw),signal:AbortSignal.timeout(6000)});
  const response=await fetch(audience,{method:"POST",redirect:"error",cache:"no-store",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
    body:raw,signal:AbortSignal.timeout(22000)});
  check(response.status===200);
  return response.json();
}
