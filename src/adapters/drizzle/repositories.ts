import { randomUUID } from "node:crypto";
import { and, eq, or, lte, gte, gt, lt, ne, isNull, inArray, asc, desc, sql, type SQL } from "drizzle-orm";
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
  EnqueueAuditWrite,
  EnqueueWriteResult,
  MessageStatePatch,
  SendingClaim,
  ListMessagesQuery,
  NewApiKey,
  StoredWebhookEvent,
  WebhookDisposition,
  WebhookIdentityQuery,
  WebhookRecordMeta,
} from "../../ports/repositories.js";
import { TERMINAL_STATES, type LifecycleState } from "../../domain/lifecycle.js";
import { waitForBatchPause } from "../../domain/retention.js";
import type { Message, Sealed } from "../../domain/message.js";
import type { SuppressionEntry, SuppressionReason } from "../../domain/suppression.js";
import type { ApiKey } from "../../domain/api-key.js";
import type { AuditEvent, NewAuditEvent } from "../../domain/audit.js";
import type { WebhookEvent } from "../../domain/webhook.js";
import type { OutpostDb } from "./db.js";
import { outbox, suppressions, auditEvents, apiKeys, webhookEvents, type WebhookRow } from "./schema.js";
import { rowToMessage, rowToSuppression, rowToApiKey, rowToAuditEvent } from "./mappers.js";

/** Tombstone written into PII columns on redaction (TDR §3.9). */
const REDACTED: Sealed = { alg: "redacted", ciphertext: "" };

const IDEMPOTENCY_CONSTRAINT = "outpost_outbox_idempotency_key_uq";

function isOutboxIdempotencyConflict(error: unknown): boolean {
  return matchesIdempotencyConstraint(error) || matchesIdempotencyConstraint(causeOf(error));
}

function causeOf(error: unknown): unknown {
  if (typeof error !== "object" || error === null || !("cause" in error)) return undefined;
  return (error as { cause: unknown }).cause;
}

function matchesIdempotencyConstraint(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; constraint?: unknown; constraint_name?: unknown };
  const constraint = candidate.constraint ?? candidate.constraint_name;
  return candidate.code === "23505" && constraint === IDEMPOTENCY_CONSTRAINT;
}

export class DrizzleOutboxRepository implements OutboxRepository, OutboxSealMigration {
  constructor(private readonly db: OutpostDb) {}

  async insert(msg: NewMessage): Promise<Message> {
    const [row] = await this.db
      .insert(outbox)
      .values({
        ...(msg.id ? { id: msg.id } : {}),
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
        scheduledFor: msg.scheduledFor,
        nextAttemptAt: msg.nextAttemptAt,
      })
      .returning();
    return rowToMessage(row!);
  }

  async insertWithEnqueueAudit(msg: NewMessage, audit: EnqueueAuditWrite): Promise<EnqueueWriteResult> {
    try {
      const message = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(outbox)
          .values({
            ...(msg.id ? { id: msg.id } : {}),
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
            scheduledFor: msg.scheduledFor,
            nextAttemptAt: msg.nextAttemptAt,
          })
          .returning();
        const inserted = rowToMessage(row!);
        await tx.insert(auditEvents).values({
          messageId: inserted.id,
          eventType: audit.eventType,
          actor: audit.actor,
          detail: audit.detail ?? null,
        });
        return inserted;
      });
      return { message, deduplicated: false };
    } catch (error) {
      if (isOutboxIdempotencyConflict(error)) {
        const existing = await this.findByIdempotencyKey(msg.idempotencyKey);
        if (existing) return { message: existing, deduplicated: true };
      }
      throw error;
    }
  }

  async findById(id: string): Promise<Message | null> {
    const [row] = await this.db.select().from(outbox).where(eq(outbox.id, id)).limit(1);
    return row ? rowToMessage(row) : null;
  }

  async findByIdempotencyKey(key: string): Promise<Message | null> {
    const [row] = await this.db
      .select()
      .from(outbox)
      .where(eq(outbox.idempotencyKey, key))
      .limit(1);
    return row ? rowToMessage(row) : null;
  }

  async findByProviderMessageId(providerMessageId: string): Promise<Message | null> {
    const [row] = await this.db
      .select()
      .from(outbox)
      .where(eq(outbox.providerMessageId, providerMessageId))
      .limit(1);
    return row ? rowToMessage(row) : null;
  }

  async list(query: ListMessagesQuery): Promise<Message[]> {
    const conds = [];
    if (query.state) conds.push(eq(outbox.state, query.state));
    if (query.recipientHmac) conds.push(eq(outbox.recipientHmac, query.recipientHmac));
    if (query.provider) conds.push(eq(outbox.provider, query.provider));
    if (query.createdAfter) conds.push(gte(outbox.createdAt, query.createdAfter));
    if (query.createdBefore) conds.push(lt(outbox.createdAt, query.createdBefore));

    const rows = await this.db
      .select()
      .from(outbox)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(outbox.createdAt))
      .limit(query.limit ?? 50)
      .offset(query.offset ?? 0);
    return rows.map(rowToMessage);
  }

  async countByState(): Promise<Record<LifecycleState, number>> {
    const rows = await this.db
      .select({ state: outbox.state, count: sql<number>`count(*)::int` })
      .from(outbox)
      .groupBy(outbox.state);

    const counts: Record<LifecycleState, number> = {
      queued: 0,
      sending: 0,
      sent: 0,
      delivered: 0,
      bounced: 0,
      complained: 0,
      failed: 0,
      suppressed: 0,
    };
    for (const row of rows) {
      counts[row.state] = row.count;
    }
    return counts;
  }

  /**
   * Atomic claim using `FOR UPDATE SKIP LOCKED` so concurrent send workers
   * never grab the same row (TDR §6). Only `queued` rows whose `next_attempt_at`
   * has passed and whose `scheduled_for` (if any) has arrived are eligible.
   */
  async claimBatchForSending(limit: number, now: Date, reclaimBefore: Date): Promise<Message[]> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(outbox)
        .where(
          or(
            and(
              eq(outbox.state, "queued"),
              lte(outbox.nextAttemptAt, now),
              or(isNull(outbox.scheduledFor), lte(outbox.scheduledFor, now)),
            ),
            // Reclaim abandoned `sending` rows past their lease.
            and(eq(outbox.state, "sending"), lt(outbox.updatedAt, reclaimBefore)),
          ),
        )
        .orderBy(asc(outbox.nextAttemptAt))
        .limit(limit)
        .for("update", { skipLocked: true });

      if (rows.length === 0) return [];
      const ids = rows.map((r) => r.id);
      await tx
        .update(outbox)
        .set({ state: "sending", updatedAt: now })
        .where(inArray(outbox.id, ids));
      return rows.map((r) => rowToMessage({ ...r, state: "sending", updatedAt: now }));
    });
  }

  async updateState(id: string, patch: MessageStatePatch): Promise<void> {
    await this.db.update(outbox).set(this.statePatch(patch)).where(eq(outbox.id, id));
  }

  async updateStateWhileSending(
    id: string,
    patch: MessageStatePatch,
    claim: SendingClaim,
  ): Promise<boolean> {
    const rows = await this.db
      .update(outbox)
      .set(this.statePatch(patch))
      .where(
        and(eq(outbox.id, id), eq(outbox.state, "sending"), eq(outbox.updatedAt, claim.updatedAt)),
      )
      .returning({ id: outbox.id });
    return rows.length > 0;
  }

  private statePatch(patch: MessageStatePatch): Partial<typeof outbox.$inferInsert> {
    const set: Partial<typeof outbox.$inferInsert> = { state: patch.state, updatedAt: new Date() };
    if (patch.attempts !== undefined) set.attempts = patch.attempts;
    if (patch.nextAttemptAt !== undefined) set.nextAttemptAt = patch.nextAttemptAt;
    if (patch.providerMessageId !== undefined) set.providerMessageId = patch.providerMessageId;
    if (patch.lastError !== undefined) set.lastError = patch.lastError;
    return set;
  }

  async listSealsForMigration(query: SealMigrationPageQuery): Promise<readonly SealMigrationRow[]> {
    const rows = await this.db
      .select({
        id: outbox.id,
        state: outbox.state,
        updatedAt: outbox.updatedAt,
        recipientSealed: outbox.recipientSealed,
        bodySealed: outbox.bodySealed,
      })
      .from(outbox)
      .where(query.afterId === undefined ? undefined : gt(outbox.id, query.afterId))
      .orderBy(asc(outbox.id))
      .limit(query.limit);
    return rows;
  }

  async replaceSealsIfUnchanged(
    id: string,
    next: SealReplacement,
    expect: SealCasExpect,
  ): Promise<boolean> {
    const rows = await this.db
      .update(outbox)
      .set({
        recipientSealed: next.recipientSealed,
        bodySealed: next.bodySealed,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(outbox.id, id),
          eq(outbox.updatedAt, expect.updatedAt),
          eq(outbox.recipientSealed, expect.recipientSealed),
          eq(outbox.bodySealed, expect.bodySealed),
          ne(outbox.state, "sending"),
        ),
      )
      .returning({ id: outbox.id });
    return rows.length > 0;
  }

  async claimTerminalForPurge(olderThan: Date, limit: number): Promise<Message[]> {
    const rows = await this.db
      .select()
      .from(outbox)
      .where(this.terminalAgedWhere(olderThan))
      .orderBy(asc(outbox.updatedAt))
      .limit(limit);
    return rows.map(rowToMessage);
  }

  async redactBatch(ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await this.db
      .update(outbox)
      .set({ recipientSealed: REDACTED, bodySealed: REDACTED, updatedAt: new Date() })
      .where(inArray(outbox.id, [...ids]))
      .returning({ id: outbox.id });
    return rows.length;
  }

  async deleteBatch(ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await this.db
      .delete(outbox)
      .where(inArray(outbox.id, [...ids]))
      .returning({ id: outbox.id });
    return rows.length;
  }

  async redactBatchIfEligible(ids: readonly string[], olderThan: Date): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await this.db
      .update(outbox)
      .set({ recipientSealed: REDACTED, bodySealed: REDACTED, updatedAt: new Date() })
      .where(and(inArray(outbox.id, [...ids]), this.terminalAgedWhere(olderThan)))
      .returning({ id: outbox.id });
    return rows.length;
  }

  async deleteBatchIfEligible(ids: readonly string[], olderThan: Date): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await this.db
      .delete(outbox)
      .where(and(inArray(outbox.id, [...ids]), this.terminalAgedWhere(olderThan)))
      .returning({ id: outbox.id });
    return rows.length;
  }

  /**
   * Select predicate for a retention cycle. `olderThan` is the cutoff the
   * caller already computed; this does not read the clock.
   */
  private terminalAgedWhere(olderThan: Date) {
    return and(
      inArray(outbox.state, [...TERMINAL_STATES]),
      lt(outbox.updatedAt, olderThan),
      sql`${outbox.bodySealed}->>'alg' <> 'redacted'`,
    );
  }
}

export class DrizzleSuppressionRepository implements SuppressionRepository {
  constructor(private readonly db: OutpostDb) {}

  async isSuppressed(recipientHmac: string): Promise<boolean> {
    const [row] = await this.db
      .select({ h: suppressions.recipientHmac })
      .from(suppressions)
      .where(eq(suppressions.recipientHmac, recipientHmac))
      .limit(1);
    return !!row;
  }

  async get(recipientHmac: string): Promise<SuppressionEntry | null> {
    const [row] = await this.db
      .select()
      .from(suppressions)
      .where(eq(suppressions.recipientHmac, recipientHmac))
      .limit(1);
    return row ? rowToSuppression(row) : null;
  }

  async add(entry: {
    recipientHmac: string;
    reason: SuppressionReason;
    createdBy: string;
    note?: string;
  }): Promise<SuppressionEntry> {
    const [row] = await this.db
      .insert(suppressions)
      .values({
        recipientHmac: entry.recipientHmac,
        reason: entry.reason,
        createdBy: entry.createdBy,
        note: entry.note ?? null,
      })
      // Idempotent: a repeat suppression keeps the original reason/timestamp.
      .onConflictDoNothing({ target: suppressions.recipientHmac })
      .returning();
    return row ? rowToSuppression(row) : (await this.get(entry.recipientHmac))!;
  }

  async remove(recipientHmac: string): Promise<boolean> {
    const rows = await this.db
      .delete(suppressions)
      .where(eq(suppressions.recipientHmac, recipientHmac))
      .returning({ h: suppressions.recipientHmac });
    return rows.length > 0;
  }

  async list(limit: number, offset: number): Promise<SuppressionEntry[]> {
    const rows = await this.db
      .select()
      .from(suppressions)
      .orderBy(desc(suppressions.createdAt))
      .limit(limit)
      .offset(offset);
    return rows.map(rowToSuppression);
  }
}

export class DrizzleAuditRepository implements AuditRepository {
  constructor(private readonly db: OutpostDb) {}

  async append(event: NewAuditEvent): Promise<AuditEvent> {
    const [row] = await this.db
      .insert(auditEvents)
      .values({
        messageId: event.messageId,
        eventType: event.eventType,
        actor: event.actor,
        detail: event.detail ?? null,
      })
      .returning();
    return rowToAuditEvent(row!);
  }

  async listForMessage(messageId: string): Promise<AuditEvent[]> {
    const rows = await this.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.messageId, messageId))
      .orderBy(asc(auditEvents.at));
    return rows.map(rowToAuditEvent);
  }

  async purgeOlderThan(cutoff: Date, batchSize: number, pauseMs = 0): Promise<number> {
    let total = 0;
    for (;;) {
      // Delete in batches via a subselect of ids to keep locks short.
      const ids = await this.db
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(lt(auditEvents.at, cutoff))
        .limit(batchSize);
      if (ids.length === 0) break;
      await this.db.delete(auditEvents).where(
        inArray(
          auditEvents.id,
          ids.map((r) => r.id),
        ),
      );
      total += ids.length;
      if (ids.length < batchSize) break;
      await waitForBatchPause(pauseMs);
    }
    return total;
  }
}

export class DrizzleApiKeyRepository implements ApiKeyRepository {
  constructor(private readonly db: OutpostDb) {}

  async insert(key: NewApiKey): Promise<ApiKey> {
    const [row] = await this.db
      .insert(apiKeys)
      .values({
        label: key.label,
        keyHash: key.keyHash,
        scopes: [...key.scopes],
        expiresAt: key.expiresAt,
      })
      .returning();
    return rowToApiKey(row!);
  }

  async findByHash(keyHash: string): Promise<ApiKey | null> {
    const [row] = await this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.keyHash, keyHash))
      .limit(1);
    return row ? rowToApiKey(row) : null;
  }

  async findById(id: string): Promise<ApiKey | null> {
    const [row] = await this.db.select().from(apiKeys).where(eq(apiKeys.id, id)).limit(1);
    return row ? rowToApiKey(row) : null;
  }

  async list(): Promise<ApiKey[]> {
    const rows = await this.db.select().from(apiKeys).orderBy(desc(apiKeys.createdAt));
    return rows.map(rowToApiKey);
  }

  async revoke(id: string, at: Date): Promise<boolean> {
    const rows = await this.db
      .update(apiKeys)
      .set({ revokedAt: at })
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
      .returning({ id: apiKeys.id });
    return rows.length > 0;
  }

  async touchLastUsed(id: string, at: Date): Promise<void> {
    await this.db.update(apiKeys).set({ lastUsedAt: at }).where(eq(apiKeys.id, id));
  }
}

export class DrizzleWebhookEventRepository implements WebhookEventRepository {
  constructor(private readonly db: OutpostDb) {}

  async record(event: WebhookEvent, meta?: WebhookRecordMeta): Promise<void> {
    await this.db.insert(webhookEvents).values({
      id: randomUUID(),
      provider: event.provider,
      type: event.type,
      providerMessageId: event.providerMessageId,
      recipient: null,
      isHardBounce: event.isHardBounce ?? null,
      occurredAt: event.occurredAt ?? null,
      providerEventId: event.providerEventId ?? null,
      verifiedAt: event.verifiedAt ?? null,
      disposition: meta?.disposition ?? "pending",
      raw: event.raw,
    });
  }

  async findByIdentity(query: WebhookIdentityQuery): Promise<StoredWebhookEvent | null> {
    const [row] = await this.db
      .select()
      .from(webhookEvents)
      .where(identityWhere(query))
      .orderBy(asc(webhookEvents.receivedAt), asc(webhookEvents.id))
      .limit(1);
    return row ? rowToStoredWebhook(row) : null;
  }

  async listPendingByProviderMessageId(
    providerMessageId: string,
  ): Promise<readonly StoredWebhookEvent[]> {
    const rows = await this.db
      .select()
      .from(webhookEvents)
      .where(
        and(
          eq(webhookEvents.providerMessageId, providerMessageId),
          eq(webhookEvents.disposition, "pending"),
        ),
      )
      .orderBy(asc(webhookEvents.receivedAt), asc(webhookEvents.id));
    return rows.map(rowToStoredWebhook);
  }

  async setDisposition(id: string, disposition: WebhookDisposition): Promise<void> {
    await this.db.update(webhookEvents).set({ disposition }).where(eq(webhookEvents.id, id));
  }

  async deleteOlderThan(olderThan: Date): Promise<number> {
    const rows = await this.db
      .delete(webhookEvents)
      .where(lt(webhookEvents.receivedAt, olderThan))
      .returning({ id: webhookEvents.id });
    return rows.length;
  }
}

function identityWhere(query: WebhookIdentityQuery): SQL {
  switch (query.match) {
    case "providerEvent":
      return and(
        eq(webhookEvents.provider, query.provider),
        eq(webhookEvents.providerEventId, query.providerEventId),
      )!;
    case "providerMessage":
      return and(
        eq(webhookEvents.provider, query.provider),
        eq(webhookEvents.providerMessageId, query.providerMessageId),
        eq(webhookEvents.type, query.type),
        query.occurredAt === null
          ? isNull(webhookEvents.occurredAt)
          : eq(webhookEvents.occurredAt, query.occurredAt),
      )!;
    case "settledWithoutEventId":
      return and(
        isNull(webhookEvents.providerEventId),
        eq(webhookEvents.provider, query.provider),
        eq(webhookEvents.providerMessageId, query.providerMessageId),
        eq(webhookEvents.type, query.type),
      )!;
  }
}

function rowToStoredWebhook(row: WebhookRow): StoredWebhookEvent {
  return {
    id: row.id,
    // Legacy rows have a null disposition. Keep that at runtime so it is not pending.
    disposition: row.disposition as WebhookDisposition,
    receivedAt: row.receivedAt,
    messageId: null,
    event: {
      provider: row.provider,
      type: row.type as WebhookEvent["type"],
      providerMessageId: row.providerMessageId,
      ...(row.recipient !== null ? { recipient: row.recipient } : {}),
      ...(row.isHardBounce !== null ? { isHardBounce: row.isHardBounce } : {}),
      ...(row.occurredAt !== null ? { occurredAt: row.occurredAt } : {}),
      ...(row.providerEventId !== null ? { providerEventId: row.providerEventId } : {}),
      ...(row.verifiedAt !== null ? { verifiedAt: row.verifiedAt } : {}),
      raw: row.raw,
    },
  };
}
