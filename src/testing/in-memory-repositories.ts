import { randomUUID } from "node:crypto";
import type {
  OutboxRepository,
  OutboxSealMigration,
  SealMigrationPageQuery,
  SealMigrationRow,
  SealReplacement,
  SealCasExpect,
  SuppressionRepository,
  AuditRepository,
  ApiKeyRepository,
  WebhookEventRepository,
  NewMessage,
  MessageStatePatch,
  SendingClaim,
  ListMessagesQuery,
  NewApiKey,
  StoredWebhookEvent,
  WebhookDisposition,
  WebhookIdentityQuery,
  WebhookRecordMeta,
} from "../ports/repositories.js";
import type { Message, Sealed } from "../domain/message.js";
import type { SuppressionEntry, SuppressionReason } from "../domain/suppression.js";
import type { ApiKey } from "../domain/api-key.js";
import type { AuditEvent, NewAuditEvent } from "../domain/audit.js";
import type { WebhookEvent } from "../domain/webhook.js";
import { TERMINAL_STATES, type LifecycleState } from "../domain/lifecycle.js";
import { waitForBatchPause } from "../domain/retention.js";

const REDACTED: Sealed = { alg: "redacted", ciphertext: "" };

/** Key order does not decide a match. Undefined fields are absent. */
function canonicalSeal(seal: Sealed): string {
  const source = seal as unknown as Record<string, unknown>;
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    if (source[key] !== undefined) ordered[key] = source[key];
  }
  return JSON.stringify(ordered);
}
const TERMINAL = new Set<LifecycleState>(TERMINAL_STATES);

/**
 * In-memory repositories mirroring the Drizzle adapter's semantics, for tests,
 * CI, and local prototyping with NO database. They are NOT concurrency-safe
 * across processes and hold everything in RAM — never use them in production.
 */
export class InMemoryOutboxRepository implements OutboxRepository, OutboxSealMigration {
  readonly messages = new Map<string, Message>();

  /** Optional injected clock so retention/lifecycle is deterministic in tests. */
  constructor(private readonly clock: () => Date = () => new Date()) {}

  async insert(msg: NewMessage): Promise<Message> {
    const now = this.clock();
    const message: Message = {
      id: msg.id ?? randomUUID(),
      idempotencyKey: msg.idempotencyKey,
      state: msg.state,
      recipientHmac: msg.recipientHmac,
      recipientSealed: msg.recipientSealed,
      bodySealed: msg.bodySealed,
      subject: msg.subject,
      templateId: msg.templateId,
      templateVersion: msg.templateVersion,
      provider: msg.provider,
      metadata: msg.metadata,
      attempts: 0,
      nextAttemptAt: msg.nextAttemptAt,
      scheduledFor: msg.scheduledFor,
      providerMessageId: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    this.messages.set(message.id, message);
    return { ...message };
  }

  async findById(id: string): Promise<Message | null> {
    const m = this.messages.get(id);
    return m ? { ...m } : null;
  }

  async findByIdempotencyKey(key: string): Promise<Message | null> {
    for (const m of this.messages.values()) if (m.idempotencyKey === key) return { ...m };
    return null;
  }

  async findByProviderMessageId(id: string): Promise<Message | null> {
    for (const m of this.messages.values()) if (m.providerMessageId === id) return { ...m };
    return null;
  }

  async list(query: ListMessagesQuery): Promise<Message[]> {
    let all = [...this.messages.values()];
    if (query.state) all = all.filter((m) => m.state === query.state);
    if (query.recipientHmac) all = all.filter((m) => m.recipientHmac === query.recipientHmac);
    if (query.provider) all = all.filter((m) => m.provider === query.provider);
    if (query.createdAfter) all = all.filter((m) => m.createdAt >= query.createdAfter!);
    if (query.createdBefore) all = all.filter((m) => m.createdAt < query.createdBefore!);
    all.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const offset = query.offset ?? 0;
    return all.slice(offset, offset + (query.limit ?? 50)).map((m) => ({ ...m }));
  }

  async countByState(): Promise<Record<LifecycleState, number>> {
    const counts = {
      queued: 0,
      sending: 0,
      sent: 0,
      delivered: 0,
      bounced: 0,
      complained: 0,
      failed: 0,
      suppressed: 0,
    } satisfies Record<LifecycleState, number>;
    for (const m of this.messages.values()) {
      counts[m.state]++;
    }
    return counts;
  }

  async claimBatchForSending(limit: number, now: Date, reclaimBefore: Date): Promise<Message[]> {
    const claimed: Message[] = [];
    const eligible = [...this.messages.values()]
      .filter(
        (m) =>
          (m.state === "queued" &&
            m.nextAttemptAt <= now &&
            (m.scheduledFor === null || m.scheduledFor <= now)) ||
          (m.state === "sending" && m.updatedAt < reclaimBefore),
      )
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime())
      .slice(0, limit);
    for (const m of eligible) {
      m.state = "sending";
      m.updatedAt = now;
      claimed.push({ ...m });
    }
    return claimed;
  }

  async updateState(id: string, patch: MessageStatePatch): Promise<void> {
    const m = this.messages.get(id);
    if (!m) return;
    this.applyPatch(m, patch);
  }

  async updateStateWhileSending(
    id: string,
    patch: MessageStatePatch,
    claim: SendingClaim,
  ): Promise<boolean> {
    const m = this.messages.get(id);
    if (!m || m.state !== "sending" || m.updatedAt.getTime() !== claim.updatedAt.getTime()) {
      return false;
    }
    this.applyPatch(m, patch);
    return true;
  }

  private applyPatch(m: Message, patch: MessageStatePatch): void {
    m.state = patch.state;
    if (patch.attempts !== undefined) m.attempts = patch.attempts;
    if (patch.nextAttemptAt !== undefined) m.nextAttemptAt = patch.nextAttemptAt;
    if (patch.providerMessageId !== undefined) m.providerMessageId = patch.providerMessageId;
    if (patch.lastError !== undefined) m.lastError = patch.lastError;
    m.updatedAt = this.clock();
  }

  async listSealsForMigration(query: SealMigrationPageQuery): Promise<readonly SealMigrationRow[]> {
    return [...this.messages.values()]
      .filter((message) => query.afterId === undefined || message.id > query.afterId)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, query.limit)
      .map((message) => ({
        id: message.id,
        state: message.state,
        updatedAt: new Date(message.updatedAt.getTime()),
        recipientSealed: { ...message.recipientSealed },
        bodySealed: { ...message.bodySealed },
      }));
  }

  async replaceSealsIfUnchanged(
    id: string,
    next: SealReplacement,
    expect: SealCasExpect,
  ): Promise<boolean> {
    const message = this.messages.get(id);
    if (
      !message ||
      message.state === "sending" ||
      message.updatedAt.getTime() !== expect.updatedAt.getTime() ||
      canonicalSeal(message.recipientSealed) !== canonicalSeal(expect.recipientSealed) ||
      canonicalSeal(message.bodySealed) !== canonicalSeal(expect.bodySealed)
    ) {
      return false;
    }
    message.recipientSealed = { ...next.recipientSealed };
    message.bodySealed = { ...next.bodySealed };
    message.updatedAt = this.clock();
    return true;
  }

  async claimTerminalForPurge(olderThan: Date, limit: number): Promise<Message[]> {
    return [...this.messages.values()]
      .filter((m) => this.isPurgeEligible(m, olderThan))
      .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
      .slice(0, limit)
      .map((m) => ({ ...m }));
  }

  async redactBatch(ids: readonly string[]): Promise<number> {
    let n = 0;
    for (const id of ids) {
      const m = this.messages.get(id);
      if (m) {
        m.recipientSealed = REDACTED;
        m.bodySealed = REDACTED;
        m.updatedAt = this.clock();
        n++;
      }
    }
    return n;
  }

  async deleteBatch(ids: readonly string[]): Promise<number> {
    let n = 0;
    for (const id of ids) if (this.messages.delete(id)) n++;
    return n;
  }

  async redactBatchIfEligible(ids: readonly string[], olderThan: Date): Promise<number> {
    if (ids.length === 0) return 0;
    const wanted = new Set(ids);
    let n = 0;
    for (const message of this.messages.values()) {
      if (!wanted.has(message.id) || !this.isPurgeEligible(message, olderThan)) continue;
      message.recipientSealed = REDACTED;
      message.bodySealed = REDACTED;
      message.updatedAt = this.clock();
      n++;
    }
    return n;
  }

  async deleteBatchIfEligible(ids: readonly string[], olderThan: Date): Promise<number> {
    if (ids.length === 0) return 0;
    let n = 0;
    for (const id of new Set(ids)) {
      const message = this.messages.get(id);
      if (!message || !this.isPurgeEligible(message, olderThan)) continue;
      this.messages.delete(id);
      n++;
    }
    return n;
  }

  /** Same strict predicate as `claimTerminalForPurge`. `olderThan` is the caller's cutoff. */
  private isPurgeEligible(message: Message, olderThan: Date): boolean {
    return (
      TERMINAL.has(message.state) &&
      message.updatedAt < olderThan &&
      message.bodySealed.alg !== "redacted"
    );
  }
}

export class InMemorySuppressionRepository implements SuppressionRepository {
  readonly entries = new Map<string, SuppressionEntry>();

  async isSuppressed(recipientHmac: string): Promise<boolean> {
    return this.entries.has(recipientHmac);
  }
  async get(recipientHmac: string): Promise<SuppressionEntry | null> {
    return this.entries.get(recipientHmac) ?? null;
  }
  async add(entry: {
    recipientHmac: string;
    reason: SuppressionReason;
    createdBy: string;
    note?: string;
  }): Promise<SuppressionEntry> {
    const existing = this.entries.get(entry.recipientHmac);
    if (existing) return existing;
    const created: SuppressionEntry = { ...entry, createdAt: new Date() };
    this.entries.set(entry.recipientHmac, created);
    return created;
  }
  async remove(recipientHmac: string): Promise<boolean> {
    return this.entries.delete(recipientHmac);
  }
  async list(limit: number, offset: number): Promise<SuppressionEntry[]> {
    return [...this.entries.values()]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(offset, offset + limit);
  }
}

export class InMemoryAuditRepository implements AuditRepository {
  readonly events: AuditEvent[] = [];

  constructor(private readonly clock: () => Date = () => new Date()) {}

  async append(event: NewAuditEvent): Promise<AuditEvent> {
    const created: AuditEvent = {
      id: randomUUID(),
      messageId: event.messageId,
      eventType: event.eventType,
      actor: event.actor,
      detail: event.detail ?? null,
      at: this.clock(),
    };
    this.events.push(created);
    return created;
  }
  async listForMessage(messageId: string): Promise<AuditEvent[]> {
    return this.events.filter((e) => e.messageId === messageId);
  }
  async purgeOlderThan(cutoff: Date, batchSize: number, pauseMs = 0): Promise<number> {
    const doomed = this.events.filter((event) => event.at < cutoff);
    const size = batchSize > 0 ? batchSize : doomed.length || 1;
    let removed = 0;
    for (let offset = 0; offset < doomed.length; offset += size) {
      const ids = new Set(doomed.slice(offset, offset + size).map((event) => event.id));
      for (let i = this.events.length - 1; i >= 0; i--) {
        if (ids.has(this.events[i]!.id)) this.events.splice(i, 1);
      }
      removed += ids.size;
      if (ids.size === size) await waitForBatchPause(pauseMs);
    }
    return removed;
  }
}

export class InMemoryApiKeyRepository implements ApiKeyRepository {
  readonly keys = new Map<string, ApiKey>();

  async insert(key: NewApiKey): Promise<ApiKey> {
    const created: ApiKey = {
      id: randomUUID(),
      label: key.label,
      keyHash: key.keyHash,
      scopes: key.scopes,
      expiresAt: key.expiresAt,
      revokedAt: null,
      createdAt: new Date(),
      lastUsedAt: null,
    };
    this.keys.set(created.id, created);
    return created;
  }
  async findByHash(keyHash: string): Promise<ApiKey | null> {
    for (const k of this.keys.values()) if (k.keyHash === keyHash) return { ...k };
    return null;
  }
  async findById(id: string): Promise<ApiKey | null> {
    const k = this.keys.get(id);
    return k ? { ...k } : null;
  }
  async list(): Promise<ApiKey[]> {
    return [...this.keys.values()];
  }
  async revoke(id: string, at: Date): Promise<boolean> {
    const k = this.keys.get(id);
    if (!k || k.revokedAt) return false;
    k.revokedAt = at;
    return true;
  }
  async touchLastUsed(id: string, at: Date): Promise<void> {
    const k = this.keys.get(id);
    if (k) k.lastUsedAt = at;
  }
}

interface StoredWebhookRow {
  readonly id: string;
  disposition: WebhookDisposition | null;
  readonly receivedAt: Date;
  readonly messageId: null;
  readonly event: WebhookEvent;
}

export class InMemoryWebhookEventRepository implements WebhookEventRepository {
  readonly events: WebhookEvent[] = [];
  private readonly rows: StoredWebhookRow[] = [];

  constructor(private readonly now?: () => Date) {}

  async record(event: WebhookEvent, meta?: WebhookRecordMeta): Promise<void> {
    const stored = withoutRecipient(event);
    this.events.push(stored);
    this.rows.push({
      id: randomUUID(),
      disposition: meta?.disposition ?? "pending",
      receivedAt: (this.now ?? (() => new Date()))(),
      messageId: null,
      event: stored,
    });
  }

  async findByIdentity(query: WebhookIdentityQuery): Promise<StoredWebhookEvent | null> {
    const row = this.rows.find((candidate) => webhookIdentityMatches(candidate, query));
    return row ? toStoredWebhook(row) : null;
  }

  async listPendingByProviderMessageId(
    providerMessageId: string,
  ): Promise<readonly StoredWebhookEvent[]> {
    return this.rows
      .filter(
        (row) => row.event.providerMessageId === providerMessageId && row.disposition === "pending",
      )
      .map(toStoredWebhook);
  }

  async setDisposition(id: string, disposition: WebhookDisposition): Promise<void> {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (row) row.disposition = disposition;
  }

  async deleteOlderThan(olderThan: Date): Promise<number> {
    const keep = this.rows.filter((row) => row.receivedAt.getTime() >= olderThan.getTime());
    const removed = this.rows.length - keep.length;
    const kept = new Set(keep.map((row) => row.event));
    this.rows.length = 0;
    this.rows.push(...keep);
    const nextEvents = this.events.filter((event) => kept.has(event));
    this.events.length = 0;
    this.events.push(...nextEvents);
    return removed;
  }
}

function withoutRecipient(event: WebhookEvent): WebhookEvent {
  const { recipient: _recipient, ...stored } = event;
  return stored;
}

function webhookIdentityMatches(row: StoredWebhookRow, query: WebhookIdentityQuery): boolean {
  const event = row.event;
  switch (query.match) {
    case "providerEvent":
      return event.provider === query.provider && event.providerEventId === query.providerEventId;
    case "providerMessage":
      return (
        event.provider === query.provider &&
        event.providerMessageId === query.providerMessageId &&
        event.type === query.type &&
        sameInstant(event.occurredAt, query.occurredAt)
      );
    case "settledWithoutEventId":
      return (
        (event.providerEventId === undefined || event.providerEventId === null) &&
        event.provider === query.provider &&
        event.providerMessageId === query.providerMessageId &&
        event.type === query.type
      );
  }
}

/** A null query instant matches only a missing stored timestamp. */
function sameInstant(stored: Date | undefined, query: Date | null): boolean {
  if (query === null) return stored === undefined;
  if (stored === undefined) return false;
  return stored.getTime() === query.getTime();
}

function toStoredWebhook(row: StoredWebhookRow): StoredWebhookEvent {
  const event = row.event;
  return {
    id: row.id,
    disposition: row.disposition as WebhookDisposition,
    receivedAt: new Date(row.receivedAt.getTime()),
    messageId: null,
    event: {
      provider: event.provider,
      type: event.type,
      providerMessageId: event.providerMessageId,
      ...(event.recipient !== undefined ? { recipient: event.recipient } : {}),
      isHardBounce: event.isHardBounce,
      occurredAt: event.occurredAt === undefined ? undefined : new Date(event.occurredAt.getTime()),
      providerEventId: event.providerEventId,
      verifiedAt: event.verifiedAt === undefined ? undefined : new Date(event.verifiedAt.getTime()),
      raw: event.raw,
    },
  };
}
