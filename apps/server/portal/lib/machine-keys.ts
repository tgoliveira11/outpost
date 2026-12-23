import "server-only";
import { SECURE_AUTH_PACKAGE_VERSION } from "@tgoliveira/secure-auth";
import { createSecureAuth } from "@tgoliveira/secure-auth/next";
import { authSchema } from "@tgoliveira/secure-auth/drizzle/schema";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { controlDb, secureAuth } from "./secure";
import { enabled } from "./showcase-host";

import { managed, showcase } from "./projects";
export const purpose = (project:string) => "outpost:machine-keys:v2:"+project;
export const issuance = (project:string) => managed(project) && (project!==showcase || enabled()) && SECURE_AUTH_PACKAGE_VERSION === "0.16.3";
export const command = z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("list")}),
  z.strictObject({action:z.literal("issue"),neverExpires:z.boolean().default(false),confirmed:z.literal(true)}),
  z.strictObject({action:z.literal("rotate"),id:z.uuid(),neverExpires:z.boolean().default(false),confirmed:z.literal(true)}),
  z.strictObject({action:z.literal("revoke"),id:z.uuid(),confirmed:z.literal(true)})
]);

const denied = ():never=>{ throw Error("Unavailable") };
export async function manage(owner:{id:string;sessionId:string;mfaEnabled:boolean}, project:string, input:z.infer<typeof command>) {
  if (!owner.mfaEnabled || !managed(project)) return denied();
  return drizzle(controlDb(),{schema:authSchema}).transaction(async tx=>{
    const original=project===showcase;
    await tx.execute(original?sql`SET LOCAL search_path=pg_catalog,outpost_control_plane,pg_temp`
      :sql`SET LOCAL search_path=pg_catalog,project_mail,pg_temp`);
    await tx.execute(sql`SET LOCAL lock_timeout='3s'`);
    await tx.execute(sql`SELECT set_config('outpost.owner_id',${owner.id},true),
      set_config('outpost.session_id',${owner.sessionId},true),
      set_config('outpost.showcase_service_id',${original?process.env.SHOWCASE_SERVICE_ID!:""},true),
      set_config('outpost.project',${project},true),
      set_config('outpost.rotate_id',${input.action==="rotate"?input.id:""},true)`);
    const permanent=(input.action==="issue" || input.action==="rotate") && input.neverExpires===true;
    let secret:string|undefined, created:string|undefined;
    if(original && input.action==="revoke"){
      const [result] = await tx.execute(sql`SELECT outpost_control_plane.showcase_revoke(
        ${owner.id}::uuid,${owner.sessionId}::uuid,${input.id}::uuid) AS revoked`);
      if(result?.revoked!==true) return denied();
    } else if(input.action==="issue" || input.action==="rotate"){
      if(!issuance(project)) return denied();
      const {apiKeyService}=await createSecureAuth({...secureAuth.config,db:tx,apiKeys:{enabled:true}}).getServices();
      if(!apiKeyService.isEnabled()) return denied();
      if(permanent) await tx.execute(sql`SET LOCAL outpost.never_expires='true'`);
      const {apiKey,rawKey}=await apiKeyService.createKey({createdBy:owner.id,name:original?"Showcase identity mail":"Project mail",
        scopes:["messages:send"],expiryDays:permanent?0:30});
      if(!/^sa_[A-Za-z0-9_-]{32}$/.test(rawKey)) return denied();
      secret=rawKey;
      created=apiKey.id;
    }
    const rows = await tx.execute(original?sql`SELECT id,expires_at,revoked_at FROM
      outpost_control_plane.showcase_keys(${owner.id}::uuid,${owner.sessionId}::uuid)`
      :sql`SELECT id,expires_at,revoked_at FROM project_mail.manage(
        ${project},${owner.id}::uuid,${owner.sessionId}::uuid,${input.action==="revoke"?input.id:null}::uuid)`);
    const keys=rows.map(r=>({id:z.uuid().parse(r.id),expiresAt:r.expires_at===null?null:new Date(String(r.expires_at)).toISOString(),
      revokedAt:r.revoked_at===null?null:new Date(String(r.revoked_at)).toISOString()}));
    if(created && !keys.some(k=>k.id===created && !k.revokedAt &&
      (k.expiresAt===null ? permanent : !permanent && Date.parse(k.expiresAt)>Date.now()))) return denied();
    if(input.action==="revoke" && keys.some(k=>k.id===input.id && !k.revokedAt)) return denied();
    return {keys,canIssue:issuance(project),...(secret?{secret,created}:{})};
  });
}
