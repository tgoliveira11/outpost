import "server-only";
import { createSecureAuth } from "@tgoliveira/secure-auth/next";
import { authSchema } from "@tgoliveira/secure-auth/drizzle/schema";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import { controlDb, requireOwner, secureAuth } from "./secure";

type Owner = NonNullable<Awaited<ReturnType<typeof requireOwner>>>;
type Entry = { id: string; expiresAt: string };

const database = () => drizzle(controlDb(), {schema:authSchema});
type Tx = Parameters<Parameters<ReturnType<typeof database>["transaction"]>[0]>[0];
async function context(tx: Tx, owner: Owner) {
  if (!owner.mfaEnabled) throw Error("Factor required");
  await tx.execute(sql`SET LOCAL search_path = pg_catalog, outpost_control_plane`);
  await tx.execute(sql`SET LOCAL lock_timeout = '3s'`);
  await tx.execute(sql`SELECT set_config('outpost.revoked_key','',true),set_config('outpost.owner_id',${owner.id},true),
    set_config('outpost.session_id',${owner.sessionId},true)`);
}

export async function listRevocable(owner: Owner): Promise<Entry[]> {
  return database().transaction(async tx => {
    await context(tx,owner);
    const rows = await tx.execute(sql`SELECT id,expires_at FROM outpost_control_plane.api_keys ORDER BY expires_at`);
    return rows.map(row => ({id:String(row.id),expiresAt:new Date(String(row.expires_at)).toISOString()}));
  });
}

export async function revoke(owner: Owner, id: string): Promise<boolean> {
  return database().transaction(async tx => {
    await context(tx,owner);
    const [eligible] = await tx.execute(sql`SELECT id FROM outpost_control_plane.api_keys WHERE id=${id}`);
    if (!eligible) return false;
    // Restrict the published repository to the sanitized revocation view.
    // The control login cannot access the base table or issue credentials.
    const service = createSecureAuth({
      ...secureAuth.config, db: tx, apiKeys:{enabled:true},
    });
    const { apiKeyService } = await service.getServices();
    if (!apiKeyService.isEnabled()) throw Error("Revocation disabled");
    await apiKeyService.revokeKey(id,owner.id);
    const [result] = await tx.execute(sql`SELECT current_setting('outpost.revoked_key',true) AS confirmed`);
    if (result?.confirmed !== id) throw Error("Revocation not confirmed");
    return true;
  });
}
