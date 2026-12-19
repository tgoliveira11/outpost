import { createRequire } from "node:module";
const { createSecureAuth } = createRequire(import.meta.url)("@tgoliveira/secure-auth/next") as typeof import("@tgoliveira/secure-auth/next");
import { authSchema } from "@tgoliveira/secure-auth/drizzle/schema";
import type { SecureAuthConfig } from "@tgoliveira/secure-auth";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import type postgres from "postgres";

type Owner = {id:string;sessionId:string;mfaEnabled:boolean};
type Input = {action:"list"} | {action:"create";grantId:string;label:string;scopes:readonly string[]} |
  {action:"revoke";id:string};
const database = (client:postgres.Sql) => drizzle(client,{schema:authSchema});
type Tx = Parameters<Parameters<ReturnType<typeof database>["transaction"]>[0]>[0];

export function mcpKeys(client:postgres.Sql,config:SecureAuthConfig,owner:Owner,input:Input) {
  return database(client).transaction(tx=>mcpKeyTransaction(tx,config,owner,input));
}

// The caller owns the transaction. No key may leave this boundary until COMMIT.
export async function mcpKeyTransaction(tx:Tx,config:SecureAuthConfig,owner:Owner,input:Input) {
  if (!owner.mfaEnabled || !owner.id || !owner.sessionId) throw Error("Factor required");
  await tx.execute(sql`SET LOCAL search_path=pg_catalog,outpost_mcp,pg_temp`);
  await tx.execute(sql`SET LOCAL lock_timeout='3s'`);
  await tx.execute(sql`SELECT set_config('outpost.owner_id',${owner.id},true),
    set_config('outpost.session_id',${owner.sessionId},true),
    set_config('outpost.mcp_grant',${input.action==="create"?input.grantId:""},true)`);
  const {apiKeyService:keys}=await createSecureAuth({...config,db:tx,apiKeys:{enabled:true}}).getServices();
  if (!keys.isEnabled()) throw Error("Unavailable");
  let secret:string|undefined;
  let changed:string|undefined;
  if (input.action==="create") {
    const result=await keys.createKey({name:input.label,createdBy:owner.id,scopes:[...input.scopes],expiryDays:30});
    secret=result.rawKey;
    changed=result.apiKey.id;
  } else if (input.action==="revoke") {
    if (!(await keys.listKeys()).some(k=>k.id===input.id)) throw Error("Unavailable");
    await keys.revokeKey(input.id,owner.id);
  } else if(input.action!=="list") throw Error("Unavailable");
  const result:unknown=await tx.execute(sql`SELECT id,namespace_id,application_id,environment FROM outpost_mcp.projects`);
  const rows:Record<string,unknown>[] = Array.isArray(result)?result:(result as {rows:Record<string,unknown>[]}).rows;
  const projects=rows.map(r=>({grantId:String(r.id),namespace:String(r.namespace_id),
    applicationId:String(r.application_id),environment:String(r.environment)}));
  const clients=(await keys.listKeys()).map(k=>({
    id:k.id,label:k.name,grantId:String(k.createdBy),scopes:k.scopes,expiresAt:k.expiresAt!.toISOString()
  }));
  if ((changed && !clients.some(k=>k.id===changed)) ||
      (input.action==="revoke" && clients.some(k=>k.id===input.id))) throw Error("Unavailable");
  return {projects,clients,...(secret?{secret}:{})};
}
