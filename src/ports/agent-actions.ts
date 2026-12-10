import type {
  AgentActionChannel,
  AgentActionState,
  AgentAuthorization,
} from "../domain/agent-action.js";
import type { Sealed } from "../domain/message.js";

export interface AgentActionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly canonicalKey: string | null;
  readonly actorId: string;
  readonly action: string;
  readonly reference: string;
  readonly occurrenceId: string | null;
  readonly channel: AgentActionChannel | null;
  state: AgentActionState;
  messageId: string | null;
  inboxMessageId: string | null;
  attemptFence: number;
  /** Set once, immediately before the first provider call. */
  firstAttemptAt: Date | null;
  readonly createdAt: Date;
  updatedAt: Date;
}

export interface InboxRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly recipientRef: string;
  readonly actionId: string;
  readonly bodySealed: Sealed;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

export interface NewAgentAction {
  readonly id?: string;
  readonly tenantId: string;
  readonly canonicalKey: string | null;
  readonly actorId: string;
  readonly action: string;
  readonly reference: string;
  readonly occurrenceId: string | null;
  readonly channel: AgentActionChannel | null;
  readonly state: AgentActionState;
  readonly messageId?: string | null;
  readonly inboxMessageId?: string | null;
  readonly attemptFence?: number;
  readonly firstAttemptAt?: Date | null;
}

export interface AgentActionPatch {
  readonly state?: AgentActionState;
  readonly messageId?: string | null;
  readonly inboxMessageId?: string | null;
  readonly attemptFence?: number;
}

/** Compared in the same write as a dispatch state change. */
export interface AgentActionDispatchGuard {
  readonly messageId: string | null;
  readonly canonicalKey: string | null;
  readonly states: readonly AgentActionState[];
}

/**
 * Persistence for agent actions and the in-app inbox.
 * A Drizzle implementation built on the caller's transaction rolls back with it.
 */
export interface AgentActionRepository {
  insert(row: NewAgentAction): Promise<AgentActionRecord>;
  /**
   * Insert or return the row for `canonicalKey`. Authorized callers only.
   * The application must not call this before authorization.
   */
  insertCanonical(row: NewAgentAction & { readonly canonicalKey: string }): Promise<{
    record: AgentActionRecord;
    created: boolean;
  }>;
  findById(id: string): Promise<AgentActionRecord | null>;
  update(
    id: string,
    patch: AgentActionPatch,
    guard?: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null>;
  /**
   * Set `messageId` only when this email action does not already name another
   * message. A different id is left unchanged.
   */
  assignOwnedMessage(id: string, messageId: string): Promise<AgentActionRecord | null>;
  /**
   * Fence one uncertain provider attempt. Succeeds only when `attemptFence`
   * still matches, the guard matches, and the state is `queued` or `unavailable`.
   */
  claimUncertainAttempt(
    id: string,
    expectedFence: number,
    guard: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null>;
  /**
   * Record the first provider attempt if it is still unset and the guard matches.
   * A later call returns the existing timestamp only when the guard still matches.
   */
  markFirstAttempt(
    id: string,
    at: Date,
    guard: AgentActionDispatchGuard,
  ): Promise<AgentActionRecord | null>;
  insertInbox(row: {
    id: string;
    tenantId: string;
    recipientRef: string;
    actionId: string;
    bodySealed: Sealed;
    expiresAt: Date;
  }): Promise<InboxRecord>;
  listInbox(tenantId: string, recipientRef: string): Promise<readonly InboxRecord[]>;
  /**
   * Replace expired inbox envelopes with a redacted seal. The row stays so the
   * action can still deduplicate. A later call does not rewrite a redacted row.
   * Returns how many rows this call redacted, at most `batchSize`.
   */
  redactExpiredInbox(now: Date, batchSize: number): Promise<number>;
  /**
   * Serialize one canonical key through inbox or email side effects.
   * Postgres uses a transaction-scoped advisory lock. Memory uses a queue.
   */
  withCanonical<T>(canonicalKey: string, fn: () => Promise<T>): Promise<T>;
}

/** Host policy at dispatch. No message body is passed. */
export interface AgentReauthorizeInput {
  readonly actionId: string;
  readonly tenantId: string;
  readonly actorId: string;
  readonly action: string;
  readonly reference: string;
  readonly occurrenceId: string;
}

export type AgentReauthorize = (input: AgentReauthorizeInput) => Promise<AgentAuthorization>;
