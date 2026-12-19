import { drainQueue } from "./queue.ts";
import { transaction, type Identity, type Pool } from "./transaction.ts";

export type WakeQueue = {
  publish(id: string, signal: AbortSignal): Promise<void>;
};

function validId(value: unknown): value is string {
  return typeof value === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
}

// Failed publication leaves a durable retry when the claim expires.
export async function publishWake(pool: Pool, identity: Identity, queue: WakeQueue,
  signal?: AbortSignal): Promise<"idle" | "published" | "retry" | "stale"> {
  signal?.throwIfAborted();
  const claim = await transaction(pool, "worker", identity, async db =>
    (await db.query(`WITH candidate AS (
      SELECT s.namespace_id,s.message_id,s.generation FROM op.signals s
      JOIN op.messages m ON (m.namespace_id,m.id,m.generation) =
        (s.namespace_id,s.message_id,s.generation)
      WHERE s.namespace_id=op.scope() AND s.published_at IS NULL
        AND s.due_at<=statement_timestamp()
        AND (s.claimed_at IS NULL OR s.claimed_at<=statement_timestamp()-interval '30 seconds')
        AND m.state='queued' AND m.lane IN ('auth','standard')
        AND m.due_at<=statement_timestamp() AND m.expires_at>statement_timestamp()
        AND m.hold_owner IS NULL AND NOT m.erase_requested AND m.erased_at IS NULL
      ORDER BY s.due_at,s.message_id LIMIT 1 FOR UPDATE OF s SKIP LOCKED
    )
    UPDATE op.signals s SET claimed_at=clock_timestamp(),claim_id=gen_random_uuid()
    FROM candidate c WHERE (s.namespace_id,s.message_id,s.generation)=
      (c.namespace_id,c.message_id,c.generation)
    RETURNING s.message_id,s.generation,s.claim_id`)).rows[0]);
  if (!claim) return "idle";
  const { message_id: id, generation, claim_id: token } = claim;
  if (!validId(id) || !Number.isSafeInteger(generation) || !validId(token))
    throw Error("Invalid wake claim");
  const timeout = AbortSignal.timeout(10000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    deadline.throwIfAborted();
    await queue.publish(id, deadline);
    deadline.throwIfAborted();
  } catch {
    signal?.throwIfAborted();
    return "retry";
  }
  const marked = await transaction(pool, "worker", identity, db => db.query(
    `UPDATE op.signals SET published_at=clock_timestamp()
      WHERE namespace_id=op.scope() AND message_id=$1 AND generation=$2
        AND claim_id=$3 AND published_at IS NULL
        AND claimed_at>clock_timestamp()-interval '30 seconds'`, [id, generation, token]));
  return marked.rowCount === 1 ? "published" : "stale";
}

// Hints never select a dispatch target. Unfinished work retains its due time or lease.
export async function receiveWake(id: unknown, pool: Pool, scheduler: Pool,
  identities: readonly Identity[], signal?: AbortSignal): Promise<"ignored" | "drained"> {
  if (!validId(id)) return "ignored";
  if (!identities.length || identities.length > 25 ||
      new Set(identities.map(i => i.namespace)).size !== identities.length)
    throw Error("Invalid wake scope");
  for (const identity of identities) {
    signal?.throwIfAborted();
    const match = await transaction(pool, "worker", identity, db => db.query(
      `SELECT FROM op.messages m JOIN op.signals s
        ON (m.namespace_id,m.id,m.generation)=(s.namespace_id,s.message_id,s.generation)
        WHERE m.namespace_id=op.scope() AND m.id=$1 AND m.state='queued'
          AND m.lane IN ('auth','standard') AND m.due_at<=statement_timestamp()
          AND m.expires_at>statement_timestamp() AND s.claim_id IS NOT NULL
          AND m.hold_owner IS NULL AND NOT m.erase_requested AND m.erased_at IS NULL`, [id]));
    if (match.rowCount === 1) {
      await drainQueue(pool, scheduler, identities, signal);
      return "drained";
    }
  }
  return "ignored";
}
