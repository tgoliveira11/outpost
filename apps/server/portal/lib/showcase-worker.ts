import {projectMode} from "./pilot";
import "server-only";
import {controlDb} from "./secure";
import {createHash} from "node:crypto";
import {createRemoteJWKSet,jwtVerify} from "jose";
import {enabled} from "./showcase-host";

const issuer="https://oidc.vercel.com/tgoliveira11";
const jwks=createRemoteJWKSet(new URL(issuer+"/.well-known/jwks"),{timeoutDuration:4000});
export const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
export const deny=()=>new Response(null,{status:403,headers:{"Cache-Control":"no-store"}});
export const success=(data:object)=>Response.json(data,{headers:{"Cache-Control":"private, no-store"}});
export async function workerRequest(req:Request,route:"claim"|"relay",project=false) {
  const audience="https://outpost-server.vercel.app/api/"+(project?"project-":"showcase-")+route;
  const server=process.env.VERCEL_DEPLOYMENT_ID;
  const token=/^Bearer ([\w.-]{64,8192})$/.exec(req.headers.get("authorization")??"")?.[1];
  if(!enabled() || (project && !projectMode()) || !server || !/^dpl_[\w-]+$/.test(server) || !token ||
    req.url!==audience || req.headers.has("origin") || req.headers.has("content-encoding") ||
    req.headers.get("content-type")!=="application/json" ||
    !/^[1-9]\d{0,4}$/.test(req.headers.get("content-length")??"")) throw Error("Denied");
  const {payload:p}=await jwtVerify(token,jwks,{issuer,audience,algorithms:["RS256"],
    subject:"owner:tgoliveira11:project:outpost-worker:environment:production",
    requiredClaims:["iat","exp","jti","deployment_id"]});
  if(p.aud!==audience || p.owner!=="tgoliveira11" || p.owner_id!=="team_cYOYC1tM91CEhDC1x56dgL1y" ||
     p.project!=="outpost-worker" || p.project_id!=="prj_6FfH0gBFyJEttcfEFtJLTSyj5n6d" ||
     typeof p.deployment_id!=="string" || p.environment!=="production" || p.custom_environment_id ||
     !p.iat || !p.exp || p.iat>Date.now()/1000+5 || p.exp<=p.iat || p.exp-p.iat>7200) throw Error("Denied");
  const sql=controlDb();
  const [pin]=await sql`select worker from outpost_leases.showcase_release where singleton and server=${server}`;
  if(pin?.worker!==p.deployment_id) throw Error("Denied");
  const raw=await req.text();
  if(Buffer.byteLength(raw)>(project?92000:4096) || p.jti!==hash(raw)) throw Error("Denied");
  return JSON.parse(raw);
}
