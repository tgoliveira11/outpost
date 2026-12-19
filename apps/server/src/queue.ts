import { routingFailure } from "./routing.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { requestPolicy, reservePolicy } from "./message-policy.ts";
import { transaction, type Connection, type Identity, type Pool } from "./transaction.ts";

type Claim = Readonly<{
  namespace: string;
  id: string;
  generation: number;
  fence: string;
  deadline: string;
  correlation: string;
  ticket: Buffer;
}>;
type Outcome = "denied" | "held";

async function audit(db: Connection, identity: Identity, correlation: string, reason: string) {
  await db.query(
    `INSERT INTO op.audit(namespace_id,id,actor,reason,correlation)
     VALUES(op.scope(),$1,$2,$3,$4)`,
    [randomUUID(), identity.actor, reason, correlation],
  );
}

// A trusted host supplies the namespace. No recipient, MAC or envelope leaves SQL.
// The caller owns the returned ticket until evaluate takes it or it is discarded.
export async function claimNext(pool: Pool, identity: Identity):
  Promise<Claim | "deferred" | "idle" | "suppressed" | "expired"> {
  return transaction(pool, "worker", identity, db => claimBound(db, identity));
}

// Transaction-bound variant for the development rollback exercise. Do not use
// the ticket outside this transaction until its owner confirms commit.
export async function claimBound(db: Connection, identity: Identity, preferred: "auth" | "standard" = "standard"):
  Promise<Claim | "deferred" | "idle" | "suppressed" | "expired"> {
  const ticket = randomBytes(32);
  let returned = false;
  try {
    const [row] = (await db.query(
      `SELECT m.id,m.correlation, m.expires_at <= clock_timestamp() AS expired,
              op.blocked(m.provider,m.account,m.account_mac) OR EXISTS (
                SELECT FROM op.suppressions s
                WHERE (s.namespace_id,s.purpose,s.recipient_mac) =
                      (m.namespace_id,m.purpose,m.recipient_mac)
              ) AS suppressed
         FROM op.messages m
        WHERE m.namespace_id=op.scope() AND m.state='queued'
          AND m.hold_owner IS NULL AND NOT m.erase_requested AND m.erased_at IS NULL
          AND m.lane IN ('standard','auth') AND m.due_at <= statement_timestamp()
        ORDER BY (m.lane=$1) DESC,m.due_at,m.id LIMIT 1 FOR UPDATE OF m SKIP LOCKED`, [preferred],
    )).rows;
    if (!row) return "idle" as const;
    if (typeof row.id !== "string" || typeof row.correlation !== "string" ||
        typeof row.expired !== "boolean" || typeof row.suppressed !== "boolean") {
      throw Error("Invalid queue row");
    }
    if (row.expired || row.suppressed) {
      const state = row.expired ? "expired" as const : "suppressed" as const;
      const closed = await db.query(
        `UPDATE op.messages SET state=$2,lease_until=NULL
          WHERE namespace_id=op.scope() AND id=$1 AND state='queued'`,
        [row.id, state],
      );
      if (closed.rowCount !== 1) throw Error("Queue transition lost");
      await audit(db, identity, row.correlation, "queue " + state);
      return state;
    }
    // Recheck both suppression scopes inside the atomic ticket issuer.
    await db.query("SAVEPOINT route_budget");
    try {
      await reservePolicy(db, row.id, ticket);
    } catch (error) {
      const failure = routingFailure(error);
      if (!failure) throw error;
      // Release all tentative debits. Keep the original message lock and route.
      await db.query("ROLLBACK TO SAVEPOINT route_budget");
      await db.query("RELEASE SAVEPOINT route_budget");
      const deferred = await db.query(
        `UPDATE op.messages SET due_at=least(expires_at,clock_timestamp()+$2::interval)
          WHERE namespace_id=op.scope() AND id=$1 AND state='queued'`,
        [row.id, failure === "limited" ? "1 second" : "1 minute"]);
      if (deferred.rowCount !== 1) throw Error("Queue deferral lost");
      await audit(db,identity,row.correlation,"route " + failure);
      return "deferred" as const;
    }
    await db.query("RELEASE SAVEPOINT route_budget");
    const [lease] = (await db.query(
      `SELECT generation,fence::text,extract(epoch FROM lease_until)::text AS deadline
         FROM op.messages WHERE namespace_id=op.scope() AND id=$1
           AND state='sending' AND lease_until > clock_timestamp()`,
      [row.id],
    )).rows;
    if (!lease || typeof lease.generation !== "number" ||
        typeof lease.fence !== "string" || typeof lease.deadline !== "string") {
      throw Error("Queue reservation unavailable");
    }
    await audit(db, identity, row.correlation, "queue reserved");
    returned = true;
    return {
      namespace: identity.namespace, id: row.id, correlation: row.correlation,
      generation: lease.generation, fence: lease.fence, deadline: lease.deadline, ticket,
    };
  } finally {
    if (!returned) ticket.fill(0);
  }
}

// No transport or decryption path exists here. A positive policy stays on hold.
// Failure after the reservation commit leaves recovery to the ticket ledger.
export async function evaluate(claim: Claim, signal?: AbortSignal): Promise<Outcome> {
  try {
    const response = await requestPolicy(claim.ticket, signal);
    if (response.status !== 200) throw Error("Decision unavailable");
    const data = await response.json();
    if (!Number.isSafeInteger(data?.revision) || data.revision < 0 ||
        typeof data.authorized !== "boolean" || data.delivery !== false) {
      throw Error("Invalid decision");
    }
    return data.authorized ? "held" : "denied";
  } finally {
    claim.ticket.fill(0);
  }
}

export async function finish(pool: Pool, identity: Identity, claim: Claim, outcome: Outcome) {
  return transaction(pool, "worker", identity, db => finishBound(db, identity, claim, outcome));
}

export async function finishBound(db: Connection, identity: Identity, claim: Claim, outcome: Outcome) {
  if (identity.namespace !== claim.namespace || !["denied", "held"].includes(outcome)) return false;
  // Evaluate the live deadline only after acquiring the row. A lock wait must
  // not turn a previously eligible completion into an expired write.
  const locked = await db.query(
    `SELECT FROM op.messages WHERE namespace_id=op.scope() AND id=$1
       AND state='sending' AND generation=$2 AND fence=$3 FOR UPDATE SKIP LOCKED`,
    [claim.id, claim.generation, claim.fence],
  );
  if (locked.rowCount !== 1) return false;
  const updated = await db.query(
    `UPDATE op.messages SET state='failed',lease_until=NULL
      WHERE namespace_id=op.scope() AND id=$1 AND generation=$2 AND fence=$3
        AND state='sending' AND lane IN ('standard','auth')
        AND extract(epoch FROM lease_until)=$4::numeric
        AND lease_until > clock_timestamp() AND expires_at > clock_timestamp()
      RETURNING correlation`,
    [claim.id, claim.generation, claim.fence, claim.deadline],
  );
  const correlation = updated.rows[0]?.correlation;
  if (typeof correlation !== "string") return false;
  await audit(db, identity, correlation, "queue " + outcome);
  return true;
}

// Exactly one bounded unit per tick. No network request holds a database lock.
export async function processOne(pool: Pool, identity: Identity,
  preferred: "auth" | "standard" = "standard", signal?: AbortSignal) {
  signal?.throwIfAborted();
  const recovery = await transaction(pool, "worker", identity, async db => {
    const [row] = (await db.query("SELECT op.recover_policy() AS outcome")).rows;
    const value = row?.outcome;
    if (value === null || value === "requeued" || value === "held" || value === "expired" ||
        value === "suppressed" || value === "exhausted") return value;
    throw Error("Invalid recovery result");
  });
  if (recovery !== null) return recovery;
  signal?.throwIfAborted();
  const claim = await transaction(pool, "worker", identity, db => claimBound(db, identity, preferred));
  if (typeof claim === "string") return claim;
  const outcome = await evaluate(claim, signal);
  return await finish(pool, identity, claim, outcome) ? outcome : "stale";
}


// The scheduler provides an authorized, rotating set of identities. One tick
// owns no timers after completion. Replicas share the lane and namespace cursor.
export async function drainQueue(pool: Pool, scheduler: Pool, identities: readonly Identity[], signal?: AbortSignal) {
  if (!identities.length || identities.length > 25 ||
      new Set(identities.map(i => i.namespace)).size !== identities.length) throw Error("Invalid queue scope");
  const deadline = performance.now() + 45000;
  const counts = new Map<Awaited<ReturnType<typeof processOne>>, number>();
  const authorized = new Map(identities.map(identity => [identity.namespace, identity]));
  for (let slot = 0; slot < 25 && deadline - performance.now() >= 15000; slot++) {
    signal?.throwIfAborted();
    const turn = await transaction(scheduler,"scheduler",undefined,async db =>
      (await db.query("SELECT * FROM op.next_turn($1::text[])",[[...authorized.keys()]])).rows[0]);
    if (!turn || deadline - performance.now() < 15000) break;
    const identity = typeof turn.ns === "string" && authorized.get(turn.ns);
    if (!identity || (turn.preferred !== "auth" && turn.preferred !== "standard"))
      throw Error("Invalid scheduling decision");
    const timeout = AbortSignal.timeout(10000);
    const outcome = await processOne(pool, identity, turn.preferred,
      signal ? AbortSignal.any([signal, timeout]) : timeout);
    counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}
