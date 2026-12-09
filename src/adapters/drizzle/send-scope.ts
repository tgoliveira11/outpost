import type { EnqueuePersistenceScope } from "../../ports/repositories.js";
import type { OutpostDb } from "./db.js";
import {
  DrizzleAuditRepository,
  DrizzleOutboxRepository,
  DrizzleSuppressionRepository,
} from "./repositories.js";

/**
 * Build the three enqueue ports on one Drizzle handle.
 * `OutpostDb` is the node-postgres (and PGlite-compatible) database or the
 * transaction object `db.transaction` passes. There is no other database.
 */
export function createDrizzleSendScope(handle: OutpostDb): EnqueuePersistenceScope {
  return {
    outbox: new DrizzleOutboxRepository(handle),
    suppressions: new DrizzleSuppressionRepository(handle),
    audit: new DrizzleAuditRepository(handle),
  };
}
