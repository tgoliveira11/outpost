import { randomUUID } from "node:crypto";
import type { Sealed } from "../domain/message.js";
import type {
  AgentActionDispatchGuard,
  AgentActionPatch,
  AgentActionRecord,
  AgentActionRepository,
  InboxRecord,
  NewAgentAction,
} from "../ports/agent-actions.js";

const REDACTED_INBOX: Sealed = { alg: "redacted", ciphertext: "" };

interface Snapshot {
  readonly rows: Map<string, AgentActionRecord>;
  readonly inbox: Map<string, InboxRecord>;
}

/**
 * Process-local agent action and inbox store. Rolls back only its own maps
 * inside `transaction`. Pair it with the caller's outbox rollback when email
 * is enqueued in the same unit of work.
 */
export class InMemoryAgentActionRepository implements AgentActionRepository {
  readonly rows = new Map<string, AgentActionRecord>();
  readonly inbox = new Map<string, InboxRecord>();
  private readonly canonicalTails = new Map<string, Promise<void>>();

  snapshot(): Snapshot {
    return {
      rows: new Map(cloneRows(this.rows)),
      inbox: new Map(cloneInbox(this.inbox)),
    };
  }

  restore(snapshot: Snapshot): void {
    this.rows.clear();
    this.inbox.clear();
    for (const [id, row] of snapshot.rows) this.rows.set(id, row);
    for (const [id, row] of snapshot.inbox) this.inbox.set(id, row);
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const saved = this.snapshot();
    try {
      return await fn();
    } catch (error) {
      this.restore(saved);
      throw error;
    }
  }

  async insert(row: NewAgentAction): Promise<AgentActionRecord> {
    const stored = materialize(row);
    this.rows.set(stored.id, stored);
    return stored;
  }

  async insertCanonical(row: NewAgentAction & { readonly canonicalKey: string }): Promise<{
    record: AgentActionRecord;
    created: boolean;
  }> {
    const existing = [...this.rows.values()].find((candidate) => candidate.canonicalKey === row.canonicalKey);
    if (existing) return { record: existing, created: false };
    const stored = materialize(row);
    this.rows.set(stored.id, stored);
    return { record: stored, created: true };
  }

  async findById(id: string): Promise<AgentActionRecord | null> {
    return this.rows.get(id) ?? null;
  }

  async update(
    id: string,
    patch: AgentActionPatch,
    guard?: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null> {
    const current = this.rows.get(id);
    if (!current || (guard && !matchesDispatchGuard(current, guard))) return null;
    const next: AgentActionRecord = {
      ...current,
      ...patch,
      updatedAt: new Date(),
    };
    this.rows.set(id, next);
    return next;
  }

  async assignOwnedMessage(id: string, messageId: string): Promise<AgentActionRecord | null> {
    const current = this.rows.get(id);
    if (!current || current.channel !== "email") return null;
    if (current.messageId !== null && current.messageId !== messageId) return null;
    const next: AgentActionRecord = {
      ...current,
      messageId,
      state: "queued",
      updatedAt: new Date(),
    };
    this.rows.set(id, next);
    return next;
  }

  async claimUncertainAttempt(
    id: string,
    expectedFence: number,
    guard: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null> {
    const current = this.rows.get(id);
    if (!current || current.attemptFence !== expectedFence) return null;
    if (!matchesDispatchGuard(current, guard)) return null;
    if (current.state !== "queued" && current.state !== "unavailable") return null;
    const next: AgentActionRecord = {
      ...current,
      state: "ambiguous",
      attemptFence: expectedFence + 1,
      updatedAt: new Date(),
    };
    this.rows.set(id, next);
    return next;
  }

  async markFirstAttempt(
    id: string,
    at: Date,
    guard: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null> {
    const current = this.rows.get(id);
    if (!current || current.messageId !== guard.messageId || current.canonicalKey !== guard.canonicalKey) {
      return null;
    }
    if (current.firstAttemptAt) return current;
    if (!guard.states.includes(current.state)) return null;
    const next: AgentActionRecord = { ...current, firstAttemptAt: at, updatedAt: new Date() };
    this.rows.set(id, next);
    return next;
  }

  async insertInbox(row: {
    id: string;
    tenantId: string;
    recipientRef: string;
    actionId: string;
    bodySealed: Sealed;
    expiresAt: Date;
  }): Promise<InboxRecord> {
    const stored: InboxRecord = {
      id: row.id,
      tenantId: row.tenantId,
      recipientRef: row.recipientRef,
      actionId: row.actionId,
      bodySealed: row.bodySealed,
      expiresAt: row.expiresAt,
      createdAt: new Date(),
    };
    this.inbox.set(stored.id, stored);
    return stored;
  }

  async listInbox(tenantId: string, recipientRef: string): Promise<readonly InboxRecord[]> {
    return [...this.inbox.values()].filter(
      (row) => row.tenantId === tenantId && row.recipientRef === recipientRef,
    );
  }

  async redactExpiredInbox(now: Date, batchSize: number): Promise<number> {
    if (!Number.isFinite(batchSize) || batchSize <= 0) return 0;
    let count = 0;
    for (const [id, row] of this.inbox) {
      if (count >= batchSize) break;
      if (row.expiresAt.getTime() > now.getTime()) continue;
      if (row.bodySealed.alg === "redacted") continue;
      this.inbox.set(id, { ...row, bodySealed: REDACTED_INBOX });
      count += 1;
    }
    return count;
  }

  async withCanonical<T>(canonicalKey: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.canonicalTails.get(canonicalKey) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.canonicalTails.set(canonicalKey, tail);
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

function materialize(row: NewAgentAction): AgentActionRecord {
  const now = new Date();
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
    createdAt: now,
    updatedAt: now,
  };
}

function cloneRows(rows: Map<string, AgentActionRecord>): Map<string, AgentActionRecord> {
  return new Map([...rows.entries()].map(([id, row]) => [id, { ...row }]));
}

function cloneInbox(rows: Map<string, InboxRecord>): Map<string, InboxRecord> {
  return new Map([...rows.entries()].map(([id, row]) => [id, { ...row }]));
}

function matchesDispatchGuard(row: AgentActionRecord, guard: AgentActionDispatchGuard): boolean {
  return (
    row.messageId === guard.messageId &&
    row.canonicalKey === guard.canonicalKey &&
    guard.states.includes(row.state)
  );
}
