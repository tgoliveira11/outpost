import type { Connection, Pool } from "./transaction.ts";
import type { Usage } from "./usage.ts";

// The caller owns the transaction. Stable ordering avoids cross-host lock inversions.
export async function storeUsage(db: Connection, batch: readonly Usage[]) {
  if (!batch.length) return;
  await db.query("SET LOCAL ROLE op_identity");
  await db.query(`SELECT outpost_identity.record_usage(k,t)
    FROM unnest($1::uuid[], $2::timestamptz[]) AS samples(k,t) ORDER BY k,t`,
    [batch.map(b => b.keyId), batch.map(b => new Date(b.lastUsedAtMs))]);
}

export async function flushUsage(pool: Pool, usage: {
  drain(includeCurrent: boolean): readonly Usage[];
  record(keyId: string, usedAtMs: number): void;
}, includeCurrent = false) {
  const batch = usage.drain(includeCurrent);
  if (!batch.length) return;
  let db: Connection | undefined;
  let destroy = false;
  try {
    db = await pool.connect();
    await db.query("BEGIN");
    await storeUsage(db, batch);
    const result = await db.query("COMMIT");
    if (!("command" in result) || result.command !== "COMMIT") throw new Error("usage unavailable");
  } catch (error) {
    try { await db?.query("ROLLBACK"); } catch { destroy = true; }
    for (const b of batch) usage.record(b.keyId, b.lastUsedAtMs);
    throw error;
  } finally { db?.release(destroy); }
}
