import { flushUsage } from "./usage-store.ts";
import {productionKeyId} from "./seal.mjs";
import { showcaseActivation, requireApiKeys, requirePublishedKeys } from "./activation.mjs";
export { requireApiKeys, activationApproved } from "./activation.mjs";
import { createRequire } from "node:module";
import { SECURE_AUTH_PACKAGE_VERSION } from "@tgoliveira/secure-auth";
import type { createSecureAuth } from "@tgoliveira/secure-auth/next";
import { release } from "../provenance/pins.mjs";
import { type Pool, type Connection } from "./transaction.ts";
import { createUsageWindow } from "./usage.ts";

// The published Next entry uses server-only. Load its CJS export in Node's react-server condition.
const published = createRequire(import.meta.url)("@tgoliveira/secure-auth/next") as {
  createSecureAuth: typeof createSecureAuth;
};
type Config = Parameters<typeof createSecureAuth>[0];
type Credential = { token: string; source: string; requestId: string; audience: string };
export type Principal = Readonly<{
  keyId: string; serviceAccountId: string; tenantId: string; applicationId: string;
  environment: string; namespace: string; audience: string; grantRevision: string;
  scopes: readonly string[]; permanentShowcase?: true; expiresAt: number; active: true; enabled: true;
}>;

export function packageVersion() {
  if (SECURE_AUTH_PACKAGE_VERSION !== release.version ||
      typeof published.createSecureAuth !== "function") throw new Error("unavailable");
  return SECURE_AUTH_PACKAGE_VERSION;
}

type Limits = (stage:"source"|"principal", id:string)=> Promise<boolean>;
export function secureAuthAuthority(config:Config,pool:Pool,limit:Limits) {
  return authority(false,config,pool,limit);
}
export function showcaseAuthority(config:Config,pool:Pool,limit:Limits) {
  return authority(true,config,pool,limit);
}
function authority(showcase:boolean, config: Config, pool: Pool,
  limit: (stage: "source" | "principal", id: string) => Promise<boolean>) {
  function ready() {
    packageVersion();
    if (!showcase) return requireApiKeys(config.apiKeys?.enabled);
    if (!showcaseActivation(productionKeyId) || config.apiKeys?.enabled !== true) throw Error("unavailable");
  }
  ready();
  const auth = published.createSecureAuth(config);
  const usage = createUsageWindow();
  return Object.freeze({
    flushUsage: (includeCurrent = false) => flushUsage(pool, usage, includeCurrent),
    async verify<T>(c: Credential, use: (principal: Principal, db: Connection) => Promise<T>): Promise<T> {
      ready();
      if (showcase && c.audience !== "outpost-showcase-mail") throw Error("unauthorized");
      if (await limit("source", c.source) !== true) throw new Error("limited");
      if (!/^sa_[A-Za-z0-9_-]{32}$/.test(c.token)) throw new Error("unauthorized");
      const { apiKeyService } = await auth.getServices();
      requirePublishedKeys(apiKeyService);
      const key = await apiKeyService.validateKey(c.token);
      if (!key || (key.expiresAt === null ? !showcase : !(key.expiresAt instanceof Date && key.expiresAt.getTime() > Date.now()))) throw new Error("unauthorized");
      const db = await pool.connect();
      let destroy = false;
      try {
        await db.query("BEGIN");
        await db.query("SET LOCAL ROLE op_identity");
        const { rows: [b] } = await db.query(
          showcase ? "SELECT *,clock_timestamp() AS observed_at FROM outpost_identity.resolve_showcase($1,$2,$3)" :
          "SELECT *,clock_timestamp() AS observed_at FROM outpost_identity.resolve($1,$2,$3)", [key.keyId,c.audience,key.scopes]);
        if (!b || !(b.observed_at instanceof Date)) throw new Error("unauthorized");
        const permanent = showcase && b.permanent === true;
        // A non-expiring credential still gets a short transaction lifetime.
        // Re-resolve on every request, including during rotation overlap.
        const expiresAt = permanent && key.expiresAt === null && b.until_at === null
          ? b.observed_at.getTime() + 30000
          : key.expiresAt instanceof Date && b.until_at instanceof Date
            ? Math.min(key.expiresAt.getTime(), b.until_at.getTime()) : 0;
        const serviceAccountId = String(b.service_id);
        if (showcase && (serviceAccountId !== process.env.SHOWCASE_SERVICE_ID ||
          b.namespace_id !== "outpost-showcase" || b.application_id !== "outpost-showcase" ||
          b.tenant_id !== "tgoliveira11" || b.environment !== "production" ||
          key.scopes.length !== 1 || key.scopes[0] !== "messages:send")) throw Error("unauthorized");
        if (await limit("principal",serviceAccountId) !== true) throw new Error("limited");
        ready();
        if (!(expiresAt > Date.now())) throw new Error("unauthorized");
        const value = await use(Object.freeze({
          ...(permanent ? {permanentShowcase:true as const} : {}),
          keyId: key.keyId, serviceAccountId, tenantId: String(b.tenant_id),
          applicationId: String(b.application_id), environment: String(b.environment),
          namespace: String(b.namespace_id), audience: c.audience, grantRevision: String(b.revision),
          scopes: Object.freeze([...key.scopes]), expiresAt, active: true, enabled: true,
        }), db);
        // pg can resolve COMMIT with a ROLLBACK tag for an aborted transaction.
        const result = await db.query("COMMIT");
        if (!("command" in result) || result.command !== "COMMIT") throw new Error("unavailable");
        usage.record(key.keyId, b.observed_at.getTime());
        return value;
      } catch (error) {
        try { await db.query("ROLLBACK"); } catch { destroy = true; }
        throw error;
      } finally { db.release(destroy); }
    },
  });
}
