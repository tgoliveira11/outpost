import {createRequire} from "node:module";
import {packageVersion,type Principal} from "./secure-auth.ts";
import {bind,type Connection,type Pool} from "./transaction.ts";
import type {createSecureAuth} from "@tgoliveira/secure-auth/next";

const published=createRequire(import.meta.url)("@tgoliveira/secure-auth/next") as {createSecureAuth:typeof createSecureAuth};
const unauthorized=():never=>{throw Error("unauthorized")};
const audience="outpost-mcp";

// No ambient connection identity. Validate a dedicated Secure Auth credential on every call.
// The caller must provide an isolated verifier and a separate NOINHERIT binding pool.
export function machineAuthority(config:Parameters<typeof createSecureAuth>[0],pool:Pool,
  limit:(source:string)=>Promise<boolean>){
  packageVersion();
  if(config.apiKeys?.enabled!==true) throw Error("unavailable");
  const auth=published.createSecureAuth(config);
  return async function verify<T>(authorization:string,source:string,
    action:(db:Connection,p:Principal)=>Promise<T>):Promise<T>{
    if(!source || await limit(source)!==true) throw Error("limited");
    const raw=/^Bearer (sa_[A-Za-z0-9_-]{32})$/.exec(authorization)?.[1];
    if(!raw) return unauthorized();
    const {apiKeyService}=await auth.getServices();
    if(!apiKeyService.isEnabled()) return unauthorized();
    const key=await apiKeyService.validateKey(raw);
    if(!key?.expiresAt || !(key.expiresAt.getTime()>Date.now())) return unauthorized();
    const db=await pool.connect();
    let destroy=false;
    try {
      await db.query("BEGIN");
      await db.query("SET LOCAL ROLE op_identity");
      const row=(await db.query(`SELECT * FROM outpost_identity.resolve($1,$2,$3) r
        WHERE outpost_identity.mcp_bound($1,r.service_id)`,[key.keyId,audience,key.scopes])).rows[0];
      if(!row || !(row.until_at instanceof Date)) return unauthorized();
      const expiresAt=Math.min(row.until_at.getTime(),key.expiresAt.getTime());
      const p:Principal=Object.freeze({namespace:String(row.namespace_id),tenantId:String(row.tenant_id),
        applicationId:String(row.application_id),environment:String(row.environment),keyId:key.keyId,
        serviceAccountId:String(row.service_id),grantRevision:String(row.revision),audience,
        scopes:Object.freeze([...key.scopes]),active:true,enabled:true,expiresAt});
      await bind(db,"api",{namespace:p.namespace,actor:p.serviceAccountId});
      const check=await db.query(`SELECT FROM op.namespaces WHERE namespace_id=op.scope() AND tenant_id=$1
        AND application_id=$2 AND environment=$3`,[p.tenantId,p.applicationId,p.environment]);
      if(check.rowCount!==1 || !(expiresAt>Date.now())) return unauthorized();
      const value=await action(db,p);
      if(!(expiresAt>Date.now())) return unauthorized();
      const result=await db.query("COMMIT");
      if(!("command" in result) || result.command!=="COMMIT") throw Error("unavailable");
      return value;
    }catch(e){
      try{await db.query("ROLLBACK")}catch{destroy=true}
      throw e;
    }finally{db.release(destroy)}
  }
}
