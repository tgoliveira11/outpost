import pg from "pg";
import { centralAuthEnabled } from "./activation.mjs";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { authSchema } from "@tgoliveira/secure-auth/drizzle/schema";
import type { SecureAuthConfig } from "@tgoliveira/secure-auth";
import { centralAdmission } from "./admission.ts";
import { requireApiKeys } from "./secure-auth.ts";
import type { Keys } from "./commands.ts";

function connection(raw: string | undefined, role: string) {
  let url: URL;
  try { url = new URL(raw ?? ""); } catch { throw new Error("unavailable"); }
  if (url.protocol !== "postgresql:" || url.username !== role || !url.password ||
      url.pathname !== "/outpost_server" || !url.hostname.endsWith(".neon.tech") ||
      url.search !== "?sslmode=verify-full" || url.hash || url.port) throw new Error("unavailable");
  return url;
}

// Vercel Production has two independent secrets. Only the verified host builds this boundary.
export function openAdmission(config: Omit<SecureAuthConfig,"db">, keys: Keys, audience: string,
  limit: (stage: "source" | "principal", id: string) => Promise<boolean>) {
  requireApiKeys(config.apiKeys?.enabled);
  const api = connection(process.env.DATABASE_URL,"outpost_server_app");
  const verifier = connection(process.env.SECURE_AUTH_DATABASE_URL,"outpost_verifier");
  if (api.host !== verifier.host || api.password === verifier.password) throw new Error("unavailable");
  const pool = new pg.Pool({ connectionString: api.href, max: 4, connectionTimeoutMillis: 10000 });
  pool.on("error", () => console.error("Outpost database idle connection lost"));
  const sql = postgres(verifier.href, { max: 3, connect_timeout: 10, idle_timeout: 20 });
  const close = async () => { await Promise.all([sql.end(),pool.end()]); };
  try {
    const db = drizzle(sql, { schema: authSchema });
    const admission = centralAdmission({
      keys, audience, authority: [{ ...config, db },pool,limit],
      enabled: centralAuthEnabled,
    });
    return { admission, flushUsage: admission.flushUsage, close };
  } catch (error) {
    void close().catch(() => {});
    throw error;
  }
}
