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
  Promise<Claim | "idle" | "suppressed" | "expired"> {
  const ticket = randomBytes(32);
  let returned = false;
  try {
    const result = await transaction(pool, "worker", identity, async db => {
      const [row] = (await db.query(
        `SELECT m.id,m.correlation, m.expires_at <= clock_timestamp() AS expired,
                op.blocked(m.provider,m.account,m.account_mac) OR EXISTS (
                  SELECT FROM op.suppressions s
                  WHERE (s.namespace_id,s.purpose,s.recipient_mac) =
                        (m.namespace_id,m.purpose,m.recipient_mac)
                ) AS suppressed
           FROM op.messages m
          WHERE m.namespace_id=op.scope() AND m.state='queued'
            AND m.lane IN ('standard','auth') AND m.due_at <= now()
          ORDER BY m.due_at,m.id LIMIT 1 FOR UPDATE OF m SKIP LOCKED`,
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
      await reservePolicy(db, row.id, ticket);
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
      return {
        namespace: identity.namespace, id: row.id, correlation: row.correlation,
        generation: lease.generation, fence: lease.fence, deadline: lease.deadline, ticket,
      };
    });
    returned = typeof result !== "string";
    return result;
  } finally {
    if (!returned) ticket.fill(0);
  }
}

// No transport or decryption path exists here. A positive policy stays on hold.
// Failure after the reservation commit leaves recovery to the ticket ledger.
export async function evaluate(claim: Claim): Promise<Outcome> {
  try {
    const response = await requestPolicy(claim.ticket);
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
  if (identity.namespace !== claim.namespace || !["denied", "held"].includes(outcome)) return false;
  return transaction(pool, "worker", identity, async db => {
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
  });
}

// Exactly one bounded unit per tick. No network request holds a database lock.
export async function processOne(pool: Pool, identity: Identity) {
  const recovery = await transaction(pool, "worker", identity, async db => {
    const [row] = (await db.query("SELECT op.recover_policy() AS outcome")).rows;
    const value = row?.outcome;
    if (value === null || value === "requeued" || value === "held" || value === "expired" ||
        value === "suppressed" || value === "exhausted") return value;
    throw Error("Invalid recovery result");
  });
  if (recovery !== null) return recovery;
  const claim = await claimNext(pool, identity);
  if (typeof claim === "string") return claim;
  const outcome = await evaluate(claim);
  return await finish(pool, identity, claim, outcome) ? outcome : "stale";
}
