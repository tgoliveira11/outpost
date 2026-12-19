import { transaction, type Connection, type Identity, type Pool } from "./transaction.ts";

// Only the owner of a reviewed erasure ledger may set erase_requested or holds.
// The cleanup role sees eligibility flags and a count, never snapshot contents.
export async function eraseBound(db: Connection, limit = 25, target?: string) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
      (target !== undefined && !target.trim())) throw Error("Invalid retention request");
  const { rows: [row] } = await db.query("SELECT op.erase_batch($1,$2) AS affected", [limit, target ?? null]);
  if (typeof row?.affected !== "number" || !Number.isInteger(row.affected) ||
      row.affected < 0 || row.affected > limit) throw Error("Invalid retention result");
  return row.affected;
}

export function purgeSnapshots(pool: Pool, identity: Identity, limit = 25) {
  return transaction(pool, "retention", identity, db => eraseBound(db, limit));
}

export async function purgeHistoryBound(db: Connection, limit = 25) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error("Invalid history batch");
  const { rows: [counts] } = await db.query("SELECT * FROM op.purge_history($1)", [limit]);
  for (const key of ["commands", "events", "inbox", "audit"]) {
    const count = counts?.[key];
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > limit)
      throw Error("Invalid history result");
  }
  return counts as Record<"commands" | "events" | "inbox" | "audit", number>;
}

export function purgeHistory(pool: Pool, identity: Identity, limit = 25) {
  return transaction(pool, "retention", identity, db => purgeHistoryBound(db, limit));
}
