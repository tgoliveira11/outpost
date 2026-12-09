import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type {
  AgentActionDispatchGuard,
  AgentActionPatch,
  AgentActionRecord,
  AgentActionRepository,
  InboxRecord,
  NewAgentAction,
} from "../../ports/agent-actions.js";
import type { AgentActionChannel, AgentActionState } from "../../domain/agent-action.js";
import type { Sealed } from "../../domain/message.js";

const REDACTED_INBOX: Sealed = { alg: "redacted", ciphertext: "" };
import type { OutpostDb } from "./db.js";
import { agentActions, inboxMessages } from "./schema.js";

/**
 * Agent actions and inbox rows on one Drizzle handle.
 * Pass the host transaction so a rollback removes the action, the inbox row,
 * and a `sendWithin` enqueue that used the same handle.
 *
 * `insertCanonical` and `withCanonical` do not open a transaction. The caller
 * runs both on the host transaction. `withCanonical` takes
 * `pg_advisory_xact_lock`, which lasts only until that transaction commits or
 * rolls back. `outpost_agent_actions_canonical_key_uq` is a non-partial unique
 * index on `canonical_key`, so `ON CONFLICT (canonical_key)` matches it.
 */
export function createDrizzleAgentScope(handle: OutpostDb): { actions: DrizzleAgentActionRepository } {
  return { actions: new DrizzleAgentActionRepository(handle) };
}

export class DrizzleAgentActionRepository implements AgentActionRepository {
  constructor(private readonly db: OutpostDb) {}

  async insert(row: NewAgentAction): Promise<AgentActionRecord> {
    const [stored] = await this.db.insert(agentActions).values(toInsert(row)).returning();
    return mapAction(stored!);
  }

  async insertCanonical(row: NewAgentAction & { readonly canonicalKey: string }): Promise<{
    record: AgentActionRecord;
    created: boolean;
  }> {
    // Requires the host transaction. A caught 23505 aborts that transaction
    // before a follow-up read. The unique index has no WHERE predicate.
    const [stored] = await this.db
      .insert(agentActions)
      .values(toInsert(row))
      .onConflictDoNothing({ target: agentActions.canonicalKey })
      .returning();
    if (stored) return { record: mapAction(stored), created: true };

    const [existing] = await this.db
      .select()
      .from(agentActions)
      .where(and(eq(agentActions.tenantId, row.tenantId), eq(agentActions.canonicalKey, row.canonicalKey)))
      .limit(1);
    if (!existing) {
      throw new Error("canonical agent action did not resolve to a tenant row");
    }
    return { record: mapAction(existing), created: false };
  }

  async findById(id: string): Promise<AgentActionRecord | null> {
    const [row] = await this.db.select().from(agentActions).where(eq(agentActions.id, id)).limit(1);
    return row ? mapAction(row) : null;
  }

  async update(
    id: string,
    patch: AgentActionPatch,
    guard?: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null> {
    const [row] = await this.db
      .update(agentActions)
      .set({ ...patch, updatedAt: new Date() })
      .where(guard ? and(eq(agentActions.id, id), dispatchGuard(guard)) : eq(agentActions.id, id))
      .returning();
    return row ? mapAction(row) : null;
  }

  async assignOwnedMessage(id: string, messageId: string): Promise<AgentActionRecord | null> {
    const [row] = await this.db
      .update(agentActions)
      .set({ messageId, state: "queued", updatedAt: new Date() })
      .where(
        and(
          eq(agentActions.id, id),
          eq(agentActions.channel, "email"),
          or(isNull(agentActions.messageId), eq(agentActions.messageId, messageId)),
        ),
      )
      .returning();
    return row ? mapAction(row) : null;
  }

  async claimUncertainAttempt(
    id: string,
    expectedFence: number,
    guard: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null> {
    const claimStates = guard.states.filter(
      (state): state is "queued" | "unavailable" => state === "queued" || state === "unavailable",
    );
    if (claimStates.length === 0) return null;
    const [row] = await this.db
      .update(agentActions)
      .set({
        state: "ambiguous",
        attemptFence: expectedFence + 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(agentActions.id, id),
          eq(agentActions.attemptFence, expectedFence),
          inArray(agentActions.state, claimStates),
          dispatchGuard({ ...guard, states: claimStates }),
        ),
      )
      .returning();
    return row ? mapAction(row) : null;
  }

  async markFirstAttempt(
    id: string,
    at: Date,
    guard: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null> {
    if (guard.states.length === 0) return null;
    const [claimed] = await this.db
      .update(agentActions)
      .set({ firstAttemptAt: at, updatedAt: new Date() })
      .where(and(eq(agentActions.id, id), isNull(agentActions.firstAttemptAt), dispatchGuard(guard)))
      .returning();
    if (claimed) return mapAction(claimed);
    const current = await this.findById(id);
    if (!current?.firstAttemptAt) return null;
    if (current.messageId !== guard.messageId || current.canonicalKey !== guard.canonicalKey) return null;
    return current;
  }

  async insertInbox(row: {
    id: string;
    tenantId: string;
    recipientRef: string;
    actionId: string;
    bodySealed: Sealed;
    expiresAt: Date;
  }): Promise<InboxRecord> {
    const [stored] = await this.db
      .insert(inboxMessages)
      .values({
        id: row.id,
        tenantId: row.tenantId,
        recipientRef: row.recipientRef,
        actionId: row.actionId,
        bodySealed: row.bodySealed,
        expiresAt: row.expiresAt,
      })
      .returning();
    return mapInbox(stored!);
  }

  async listInbox(tenantId: string, recipientRef: string): Promise<readonly InboxRecord[]> {
    const rows = await this.db
      .select()
      .from(inboxMessages)
      .where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.recipientRef, recipientRef)));
    return rows.map(mapInbox);
  }

  async redactExpiredInbox(now: Date, batchSize: number): Promise<number> {
    if (!Number.isFinite(batchSize) || batchSize <= 0) return 0;
    const due = await this.db
      .select({ id: inboxMessages.id })
      .from(inboxMessages)
      .where(and(lte(inboxMessages.expiresAt, now), sql`${inboxMessages.bodySealed}->>'alg' <> 'redacted'`))
      .limit(batchSize);
    if (due.length === 0) return 0;
    const ids = due.map((row) => row.id);
    const updated = await this.db
      .update(inboxMessages)
      .set({ bodySealed: REDACTED_INBOX })
      .where(
        and(
          inArray(inboxMessages.id, ids),
          lte(inboxMessages.expiresAt, now),
          sql`${inboxMessages.bodySealed}->>'alg' <> 'redacted'`,
        ),
      )
      .returning({ id: inboxMessages.id });
    return updated.length;
  }

  /**
   * Transaction-scoped advisory lock for one canonical key.
   * Call this on the host transaction. The lock does not span later transactions.
   */
  async withCanonical<T>(canonicalKey: string, fn: () => Promise<T>): Promise<T> {
    await this.db.execute(sql`select pg_advisory_xact_lock(hashtext(${canonicalKey}))`);
    return fn();
  }
}

function toInsert(row: NewAgentAction) {
  return {
    id: row.id ?? randomUUID(),
    tenantId: row.tenantId,
    canonicalKey: row.canonicalKey,
    actorId: row.actorId,
    action: row.action,
    reference: row.reference,
    occurrenceId: row.occurrenceId,
    channel: row.channel,
    state: row.state,
    messageId: row.messageId ?? null,
    inboxMessageId: row.inboxMessageId ?? null,
    attemptFence: row.attemptFence ?? 0,
    firstAttemptAt: row.firstAttemptAt ?? null,
  };
}

function mapAction(row: typeof agentActions.$inferSelect): AgentActionRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    canonicalKey: row.canonicalKey,
    actorId: row.actorId,
    action: row.action,
    reference: row.reference,
    occurrenceId: row.occurrenceId,
    channel: row.channel as AgentActionChannel | null,
    state: row.state as AgentActionState,
    messageId: row.messageId,
    inboxMessageId: row.inboxMessageId,
    attemptFence: row.attemptFence,
    firstAttemptAt: row.firstAttemptAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function dispatchGuard(guard: AgentActionDispatchGuard) {
  return and(
    guard.messageId === null ? isNull(agentActions.messageId) : eq(agentActions.messageId, guard.messageId),
    guard.canonicalKey === null ? isNull(agentActions.canonicalKey) : eq(agentActions.canonicalKey, guard.canonicalKey),
    inArray(agentActions.state, [...guard.states]),
  );
}

function mapInbox(row: typeof inboxMessages.$inferSelect): InboxRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    recipientRef: row.recipientRef,
    actionId: row.actionId,
    bodySealed: row.bodySealed,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  };
}
