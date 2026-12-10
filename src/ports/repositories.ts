import type { Message, Sealed } from "../domain/message.js";
import type { LifecycleState } from "../domain/lifecycle.js";
import type { SuppressionEntry, SuppressionReason } from "../domain/suppression.js";
import type { ApiKey, ApiScope } from "../domain/api-key.js";
import type { AuditEvent, NewAuditEvent } from "../domain/audit.js";
import type { WebhookEvent } from "../domain/webhook.js";

/**
 * Persistence ports (TDR §6). Use cases depend on these interfaces; concrete
 * Drizzle/Postgres implementations are injected at the edge (Dependency
 * Inversion). Ports are deliberately narrow (Interface Segregation): a
 * send-only consumer never has to depend on suppression-management methods.
 */

/**
 * Fields required to create a new outbox row. Timestamps are assigned by the
 * implementation. `id` is stored when the caller supplies it; otherwise the
 * implementation generates one.
 */
export interface NewMessage {
  readonly id?: string;
  readonly idempotencyKey: string;
  readonly recipientHmac: string;
  readonly recipientSealed: Sealed;
  readonly bodySealed: Sealed;
  readonly subject: string;
  readonly templateId: string | null;
  readonly templateVersion: number | null;
  readonly provider: string;
  readonly metadata: Record<string, unknown>;
  readonly state: LifecycleState;
  readonly scheduledFor: Date | null;
  readonly nextAttemptAt: Date;
}

export interface ListMessagesQuery {
  readonly state?: LifecycleState;
  readonly recipientHmac?: string;
  readonly provider?: string;
  readonly createdAfter?: Date;
  readonly createdBefore?: Date;
  readonly limit?: number;
  readonly offset?: number;
}

/** Patch applied during a state transition; impl bumps `updatedAt`. */
export interface MessageStatePatch {
  readonly state: LifecycleState;
  readonly attempts?: number;
  readonly nextAttemptAt?: Date;
  readonly providerMessageId?: string | null;
  readonly lastError?: string | null;
}

/**
 * `updatedAt` written by this generation of `claimBatchForSending`.
 * Dispatch uses it so a stale worker cannot overwrite a newer row.
 */
export interface SendingClaim {
  readonly updatedAt: Date;
}

/** Audit written with a new outbox row. The repository assigns `messageId`. */
export interface EnqueueAuditWrite {
  readonly eventType: "enqueued" | "suppressed";
  readonly actor: string;
  readonly detail?: Record<string, unknown> | null;
}

export interface EnqueueWriteResult {
  readonly message: Message;
  readonly deduplicated: boolean;
}

export interface OutboxRepository {
  insert(msg: NewMessage): Promise<Message>;

  /**
   * Insert the outbox row and its enqueue audit as one write.
   * When this is omitted, enqueue inserts and then appends the audit as two
   * steps. `deduplicated` is true when the idempotency unique index already
   * holds the key and the existing row is returned.
   */
  insertWithEnqueueAudit?(msg: NewMessage, audit: EnqueueAuditWrite): Promise<EnqueueWriteResult>;

  findById(id: string): Promise<Message | null>;
  findByIdempotencyKey(key: string): Promise<Message | null>;
  /** Correlate an inbound webhook back to its outbox row. */
  findByProviderMessageId(providerMessageId: string): Promise<Message | null>;
  list(query: ListMessagesQuery): Promise<Message[]>;

  /** Count rows grouped by lifecycle state (admin observability). */
  countByState(): Promise<Record<LifecycleState, number>>;

  /**
   * Atomically claim a batch of ready messages for sending and mark them
   * `sending`, so concurrent send workers never grab the same row. Postgres
   * impl uses `FOR UPDATE SKIP LOCKED`.
   *
   * Eligible rows are EITHER:
   *   - `queued` with `next_attempt_at <= now` and no future `scheduled_for`, OR
   *   - `sending` last updated before `reclaimBefore` — i.e. abandoned by a
   *     worker that crashed mid-dispatch (lease expiry). This makes dispatch
   *     crash-safe: a stuck row is retried rather than lost forever.
   */
  claimBatchForSending(limit: number, now: Date, reclaimBefore: Date): Promise<Message[]>;

  /** Apply a validated state transition + persist the patch. */
  updateState(id: string, patch: MessageStatePatch): Promise<void>;

  /**
   * Dispatch-only transition out of `sending`. Writes only when the row is
   * still `sending` and `updatedAt` is still this claim's timestamp.
   * Returns false when zero rows match. Optional so existing repository
   * implementations keep typechecking; the shipped adapters implement it.
   */
  updateStateWhileSending?(
    id: string,
    patch: MessageStatePatch,
    claim: SendingClaim,
  ): Promise<boolean>;

  /**
   * Rows eligible for a retention select: state is one of `TERMINAL_STATES`,
   * `updatedAt` is strictly before `olderThan`, and the body seal is not
   * already `redacted`. The caller passes the cutoff it computed for the
   * cycle. The purge write repeats this predicate.
   */
  claimTerminalForPurge(olderThan: Date, limit: number): Promise<Message[]>;

  /**
   * Wipe PII columns by id only (keep the row, metadata, and HMAC). Returns
   * the number of rows written. This does not re-check state, age, or an
   * existing tombstone. Retention does not call it.
   */
  redactBatch(ids: readonly string[]): Promise<number>;

  /**
   * Hard-delete rows by id only. Returns the number of rows removed. This
   * does not re-check eligibility. Retention does not call it.
   */
  deleteBatch(ids: readonly string[]): Promise<number>;

  /**
   * Redact PII only for ids that still match the `claimTerminalForPurge`
   * predicate against `olderThan`: terminal state, `updatedAt` strictly
   * before that cutoff, and a body seal whose `alg` is not `redacted`.
   * `olderThan` is the cutoff the caller already computed; do not read the
   * clock again. Writes only the recipient and body seals to
   * `{ alg: "redacted", ciphertext: "" }` and refreshes `updatedAt`. Returns
   * the matched count (0 for an empty id list). Optional so existing
   * repositories keep typechecking. Retention calls this and throws before
   * it writes when the method is missing.
   */
  redactBatchIfEligible?(ids: readonly string[], olderThan: Date): Promise<number>;

  /**
   * Delete only ids that match the same predicate as `redactBatchIfEligible`.
   * Returns the matched count (0 for an empty id list). Retention calls this
   * and throws before it writes when the method is missing.
   */
  deleteBatchIfEligible?(ids: readonly string[], olderThan: Date): Promise<number>;
}

/**
 * One outbox row in id order for an explicit seal migration.
 * The use case decides what to skip. Listing does not open or rewrite seals.
 */
export interface SealMigrationRow {
  readonly id: string;
  readonly state: LifecycleState;
  readonly updatedAt: Date;
  readonly recipientSealed: Sealed;
  readonly bodySealed: Sealed;
}

/** Page of rows whose id is strictly greater than `afterId`, ordered by id. */
export interface SealMigrationPageQuery {
  readonly afterId?: string;
  readonly limit: number;
}

/** The two sealed columns to write. No other outbox field is part of this patch. */
export interface SealReplacement {
  readonly recipientSealed: Sealed;
  readonly bodySealed: Sealed;
}

/**
 * Compare-and-swap witness. The write matches this `updatedAt` and both seal
 * documents, and the row must not be `sending`.
 */
export interface SealCasExpect {
  readonly updatedAt: Date;
  readonly recipientSealed: Sealed;
  readonly bodySealed: Sealed;
}

/**
 * Optional outbox capability. Repositories that omit it still enqueue and
 * dispatch. `MigrateSeals` throws before it reads when either method is missing.
 */
export interface OutboxSealMigration {
  listSealsForMigration(query: SealMigrationPageQuery): Promise<readonly SealMigrationRow[]>;
  /**
   * Replace only the two seal columns when `id`, `updatedAt`, both seal
   * documents, and a non-`sending` state still match. Returns false when
   * zero rows match. A false result leaves the row as the other writer left it.
   */
  replaceSealsIfUnchanged(
    id: string,
    next: SealReplacement,
    expect: SealCasExpect,
  ): Promise<boolean>;
}

export interface SuppressionRepository {
  isSuppressed(recipientHmac: string): Promise<boolean>;
  get(recipientHmac: string): Promise<SuppressionEntry | null>;
  add(entry: {
    recipientHmac: string;
    reason: SuppressionReason;
    createdBy: string;
    note?: string;
  }): Promise<SuppressionEntry>;
  remove(recipientHmac: string): Promise<boolean>;
  list(limit: number, offset: number): Promise<SuppressionEntry[]>;
}

/**
 * Persistence ports `EnqueueMessage` reads and writes. Pass repositories
 * built on the host Drizzle handle (`OutpostDb`, including a transaction).
 * Nested `db.transaction()` in the Drizzle outbox is a savepoint on that
 * handle. `sendWithin` does not fill a missing port from the root client.
 */
export interface EnqueuePersistenceScope {
  readonly outbox: OutboxRepository;
  readonly suppressions: SuppressionRepository;
  readonly audit: AuditRepository;
}

export interface AuditRepository {
  append(event: NewAuditEvent): Promise<AuditEvent>;
  listForMessage(messageId: string): Promise<AuditEvent[]>;
  /**
   * Delete audit rows older than the cutoff, in batches. Returns count.
   * `pauseMs`, when positive, is the wait after a full batch. Implementations
   * may ignore it.
   */
  purgeOlderThan(cutoff: Date, batchSize: number, pauseMs?: number): Promise<number>;
}

export interface NewApiKey {
  readonly label: string;
  readonly keyHash: string;
  readonly scopes: readonly ApiScope[];
  readonly expiresAt: Date | null;
}

export interface ApiKeyRepository {
  insert(key: NewApiKey): Promise<ApiKey>;
  findByHash(keyHash: string): Promise<ApiKey | null>;
  findById(id: string): Promise<ApiKey | null>;
  list(): Promise<ApiKey[]>;
  revoke(id: string, at: Date): Promise<boolean>;
  touchLastUsed(id: string, at: Date): Promise<void>;
}

/** How a stored webhook row was settled. */
export type WebhookDisposition = "pending" | "applied" | "rejected";

/**
 * Optional insert metadata. See `WebhookEventRepository.record`.
 * Adapters that persist disposition default to `pending` when this is
 * omitted or `disposition` is absent.
 */
export interface WebhookRecordMeta {
  readonly disposition?: WebhookDisposition;
}

/** One stored webhook row. `messageId` is the correlated outbox id when known. */
export interface StoredWebhookEvent {
  readonly id: string;
  readonly disposition: WebhookDisposition;
  readonly receivedAt: Date;
  readonly messageId: string | null;
  readonly event: WebhookEvent;
}

/**
 * Identity lookup. Any disposition is a hit. Return one matching row, or null.
 *
 * - `providerEvent`: (provider, providerEventId).
 * - `providerMessage`: (provider, providerMessageId, type, occurredAt).
 *   Compare instants. A null `occurredAt` matches only a stored null timestamp.
 * - `settledWithoutEventId`: a stored row whose providerEventId is null and
 *   whose (provider, providerMessageId, type) matches, ignoring occurredAt.
 *   The use case calls this only when the incoming event has no provider
 *   event id, so a new id is stored even if an older row of that type exists.
 */
export type WebhookIdentityQuery =
  | {
      readonly match: "providerEvent";
      readonly provider: string;
      readonly providerEventId: string;
    }
  | {
      readonly match: "providerMessage";
      readonly provider: string;
      readonly providerMessageId: string;
      readonly type: WebhookEvent["type"];
      readonly occurredAt: Date | null;
    }
  | {
      readonly match: "settledWithoutEventId";
      readonly provider: string;
      readonly providerMessageId: string;
      readonly type: WebhookEvent["type"];
    };

/**
 * Raw verified webhook events, kept for traceability until the retention cutoff.
 * The shipped Drizzle and in-memory adapters implement the optional methods.
 * A custom repository may omit them; the use case then skips dedupe and
 * pending apply, and retention skips webhook deletion. Transition, suppression,
 * and audit still run. Suppression uses the outbox HMAC, not a stored address.
 */
export interface WebhookEventRepository {
  /**
   * Persist a verified event. `meta.disposition` defaults to `pending` when
   * the adapter stores disposition and the argument is omitted.
   */
  record(event: WebhookEvent, meta?: WebhookRecordMeta): Promise<void>;

  /** Dedupe lookup. Absent means the use case skips identity dedupe. */
  findByIdentity?(query: WebhookIdentityQuery): Promise<StoredWebhookEvent | null>;

  /**
   * Pending rows for this provider message id. The use case sorts by
   * `receivedAt` ascending. Absent means pending apply is skipped.
   */
  listPendingByProviderMessageId?(
    providerMessageId: string,
  ): Promise<readonly StoredWebhookEvent[]>;

  /** Set disposition on an existing row after its effect is decided. */
  setDisposition?(id: string, disposition: WebhookDisposition): Promise<void>;

  /**
   * Delete every row whose `receivedAt` is strictly before `olderThan`.
   * Disposition is not a filter. Absent means retention skips this delete
   * and still redacts or deletes eligible outbox rows.
   */
  deleteOlderThan?(olderThan: Date): Promise<number>;
}
