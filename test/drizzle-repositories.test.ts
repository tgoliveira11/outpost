import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb } from "./helpers/pglite-db.js";
import type { OutpostDb } from "../src/adapters/drizzle/db.js";
import { auditEvents, outbox as outboxTable, webhookEvents } from "../src/adapters/drizzle/schema.js";
import { createOutpost } from "../src/index.js";
import { OutpostRouter } from "../src/http/handlers.js";
import { FakeEmailProvider } from "../src/testing/index.js";
import {
  DrizzleOutboxRepository,
  DrizzleSuppressionRepository,
  DrizzleAuditRepository,
  DrizzleApiKeyRepository,
  DrizzleWebhookEventRepository,
} from "../src/adapters/drizzle/repositories.js";
import { DrizzleConfigOverrideRepository } from "../src/adapters/drizzle/config-override-repository.js";
import type { Sealed } from "../src/domain/message.js";

const sealed = (s: string): Sealed => ({ alg: "plain", ciphertext: Buffer.from(s).toString("base64") });

function newMessage(overrides: Partial<Parameters<DrizzleOutboxRepository["insert"]>[0]> = {}) {
  return {
    idempotencyKey: `k-${Math.random().toString(36).slice(2)}`,
    recipientHmac: "hmac-1",
    recipientSealed: sealed("a@example.com"),
    bodySealed: sealed("body"),
    subject: "Subject",
    templateId: null,
    templateVersion: null,
    provider: "fake",
    metadata: { orderId: "1" },
    state: "queued" as const,
    scheduledFor: null,
    nextAttemptAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

let db: OutpostDb;
let close: () => Promise<void>;
let outbox: DrizzleOutboxRepository;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  outbox = new DrizzleOutboxRepository(db);
});
afterEach(async () => {
  await close();
});

describe("DrizzleOutboxRepository", () => {
  it("inserts and reads back by id / idempotency key / provider message id", async () => {
    const m = await outbox.insert(newMessage({ idempotencyKey: "ik-1" }));
    expect(m.id).toBeTruthy();
    expect(m.metadata).toEqual({ orderId: "1" });
    expect((await outbox.findById(m.id))?.idempotencyKey).toBe("ik-1");
    expect((await outbox.findByIdempotencyKey("ik-1"))?.id).toBe(m.id);
    expect(await outbox.findById("00000000-0000-0000-0000-000000000000")).toBeNull();
    expect(await outbox.findByIdempotencyKey("missing")).toBeNull();

    await outbox.updateState(m.id, { state: "sent", providerMessageId: "pm-1" });
    expect((await outbox.findByProviderMessageId("pm-1"))?.id).toBe(m.id);
    expect(await outbox.findByProviderMessageId("nope")).toBeNull();
  });

  it("returns the existing row when a second insert loses the idempotency unique index", async () => {
    const audit = {
      eventType: "enqueued" as const,
      actor: "test",
      detail: { provider: "fake" },
    };
    const first = await outbox.insertWithEnqueueAudit(newMessage({ idempotencyKey: "race-1" }), audit);
    const second = await outbox.insertWithEnqueueAudit(newMessage({ idempotencyKey: "race-1" }), audit);

    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.message.id).toBe(first.message.id);
    expect(Object.keys(second).sort()).toEqual(["deduplicated", "message"]);
    expect(await db.select().from(outboxTable)).toHaveLength(1);
    expect(await db.select().from(auditEvents)).toHaveLength(1);
  });

  it("returns the existing row when the driver reports constraint_name", async () => {
    const audit = {
      eventType: "enqueued" as const,
      actor: "test",
      detail: { provider: "fake" },
    };
    const first = await outbox.insertWithEnqueueAudit(newMessage({ idempotencyKey: "race-constraint-name" }), audit);
    const driver = (outbox as unknown as { db: { transaction: (...args: unknown[]) => Promise<unknown> } }).db;
    const transaction = driver.transaction.bind(driver);
    driver.transaction = async () => {
      throw Object.assign(new Error("wrapped"), {
        cause: { code: "23505", constraint_name: "outpost_outbox_idempotency_key_uq" },
      });
    };
    try {
      const second = await outbox.insertWithEnqueueAudit(
        newMessage({ idempotencyKey: "race-constraint-name" }),
        audit,
      );
      expect(second.deduplicated).toBe(true);
      expect(second.message.id).toBe(first.message.id);
      expect(JSON.stringify(second)).not.toContain("duplicate key");
    } finally {
      driver.transaction = transaction;
    }
  });

  it("rolls back both tables when the enqueue audit insert raises", async () => {
    await db.execute(sql.raw(`
      CREATE OR REPLACE FUNCTION outpost_test_audit_block()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RAISE EXCEPTION 'audit insert blocked';
      END;
      $$
    `));
    await db.execute(sql.raw(`
      CREATE TRIGGER outpost_test_audit_block
      BEFORE INSERT ON outpost_audit_events
      FOR EACH ROW
      EXECUTE FUNCTION outpost_test_audit_block()
    `));
    try {
      await expect(
        outbox.insertWithEnqueueAudit(newMessage({ idempotencyKey: "audit-block" }), {
          eventType: "enqueued",
          actor: "test",
          detail: { provider: "fake" },
        }),
      ).rejects.toThrow();
      expect(await db.select().from(outboxTable)).toEqual([]);
      expect(await db.select().from(auditEvents)).toEqual([]);
      await expect(outbox.findByIdempotencyKey("audit-block")).resolves.toBeNull();
    } finally {
      await db.execute(sql.raw("DROP TRIGGER IF EXISTS outpost_test_audit_block ON outpost_audit_events"));
      await db.execute(sql.raw("DROP FUNCTION IF EXISTS outpost_test_audit_block()"));
    }
  });

  it("returns the winner from HTTP when find misses once and the unique index loses", async () => {
    const key = "race-http";
    const winner = await outbox.insertWithEnqueueAudit(newMessage({ idempotencyKey: key }), {
      eventType: "enqueued",
      actor: "winner",
      detail: { provider: "fake" },
    });

    let missed = false;
    let atomicWrites = 0;
    const racing = new DrizzleOutboxRepository(db);
    const findByIdempotencyKey = racing.findByIdempotencyKey.bind(racing);
    const insertWithEnqueueAudit = racing.insertWithEnqueueAudit.bind(racing);
    racing.findByIdempotencyKey = async (idempotencyKey) => {
      if (!missed) {
        missed = true;
        return null;
      }
      return findByIdempotencyKey(idempotencyKey);
    };
    racing.insertWithEnqueueAudit = async (msg, audit) => {
      atomicWrites += 1;
      return insertWithEnqueueAudit(msg, audit);
    };

    const app = createOutpost({
      repositories: {
        outbox: racing,
        suppressions: new DrizzleSuppressionRepository(db),
        audit: new DrizzleAuditRepository(db),
        apiKeys: new DrizzleApiKeyRepository(db),
        webhookEvents: new DrizzleWebhookEventRepository(db),
      },
      providers: [new FakeEmailProvider()],
      recipientHmacKey: "test-key-at-least-16-bytes-long-aaaa",
    });
    const secret = (await app.keys.create({ label: "send", scopes: ["messages:send"] })).secret;
    const response = await new OutpostRouter(app).enqueue(
      new Request("https://x/api/outpost/messages", {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: key,
          to: "race@example.com",
          subject: "Race",
          text: "body",
        }),
      }),
    );
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toContain("duplicate key");
    expect(text).not.toContain("outpost_outbox_idempotency_key_uq");
    expect(JSON.parse(text)).toEqual({
      id: winner.message.id,
      state: winner.message.state,
      idempotencyKey: key,
      deduplicated: true,
    });
    expect(atomicWrites).toBe(1);
    expect(await db.select().from(outboxTable)).toHaveLength(1);
    const audits = await db.select().from(auditEvents);
    const forWinner = audits.filter((row) => row.messageId === winner.message.id);
    expect(forWinner).toHaveLength(1);
    expect(forWinner[0]!.eventType).toBe("enqueued");
  });

  it("lists with filters", async () => {
    await outbox.insert(newMessage({ provider: "resend", recipientHmac: "h-a" }));
    const b = await outbox.insert(newMessage({ provider: "smtp", recipientHmac: "h-b" }));
    await outbox.updateState(b.id, { state: "failed" });

    expect((await outbox.list({ provider: "resend" })).length).toBe(1);
    expect((await outbox.list({ recipientHmac: "h-b" }))[0]!.id).toBe(b.id);
    expect((await outbox.list({ state: "failed" })).length).toBe(1);
    expect((await outbox.list({ limit: 1 })).length).toBe(1);
    expect((await outbox.list({ createdAfter: new Date("2030-01-01") })).length).toBe(0);
    expect((await outbox.list({ createdBefore: new Date("2030-01-01") })).length).toBe(2);
  });

  it("claims queued rows atomically and skips future-scheduled ones", async () => {
    const now = new Date("2026-02-01T00:00:00Z");
    await outbox.insert(newMessage({ idempotencyKey: "ready" }));
    await outbox.insert(
      newMessage({ idempotencyKey: "future", scheduledFor: new Date("2030-01-01"), nextAttemptAt: new Date("2030-01-01") }),
    );
    const claimed = await outbox.claimBatchForSending(10, now, new Date("2026-01-01T00:00:00Z"));
    expect(claimed.length).toBe(1);
    expect(claimed[0]!.state).toBe("sending");
    // Second claim returns nothing new (already sending, within lease).
    expect((await outbox.claimBatchForSending(10, now, new Date("2026-01-01T00:00:00Z"))).length).toBe(0);
  });

  it("fences a stale claim and still allows an unfenced state write", async () => {
    const t1 = new Date("2026-03-01T00:00:00.000Z");
    const inserted = await outbox.insert(newMessage({ idempotencyKey: "lease-gen" }));
    const first = await outbox.claimBatchForSending(10, t1, new Date("2026-01-01T00:00:00.000Z"));
    expect(first).toHaveLength(1);
    expect(first[0]!.id).toBe(inserted.id);
    expect(first[0]!.updatedAt.toISOString()).toBe(t1.toISOString());

    const stillHeld = await outbox.claimBatchForSending(10, t1, t1);
    expect(stillHeld).toHaveLength(0);

    const t2 = new Date("2026-03-01T00:10:00.000Z");
    const second = await outbox.claimBatchForSending(10, t2, new Date(t1.getTime() + 1));
    expect(second.map((row) => row.id)).toEqual([inserted.id]);
    expect(second[0]!.updatedAt.toISOString()).toBe(t2.toISOString());

    const stale = await outbox.updateStateWhileSending(
      inserted.id,
      { state: "sent", providerMessageId: "old" },
      { updatedAt: t1 },
    );
    expect(stale).toBe(false);
    const afterStale = (await outbox.findById(inserted.id))!;
    expect(afterStale.state).toBe("sending");
    expect(afterStale.updatedAt.toISOString()).toBe(t2.toISOString());

    const current = await outbox.updateStateWhileSending(
      inserted.id,
      { state: "sent", providerMessageId: "new" },
      { updatedAt: t2 },
    );
    expect(current).toBe(true);
    const sent = (await outbox.findById(inserted.id))!;
    expect(sent.state).toBe("sent");
    expect(sent.providerMessageId).toBe("new");

    await outbox.updateState(inserted.id, { state: "delivered" });
    expect((await outbox.findById(inserted.id))!.state).toBe("delivered");
  });

  it("reclaims a stale `sending` row past the lease", async () => {
    const now = new Date("2026-02-01T00:00:00Z");
    const m = await outbox.insert(newMessage());
    await outbox.updateState(m.id, { state: "sending" }); // updatedAt ≈ real now
    // reclaimBefore far in the future → the row's updatedAt is before it → reclaimed.
    const reclaimBefore = new Date(Date.now() + 60_000);
    const claimed = await outbox.claimBatchForSending(10, now, reclaimBefore);
    expect(claimed.map((c) => c.id)).toContain(m.id);
  });

  it("applies every field of a state patch", async () => {
    const m = await outbox.insert(newMessage());
    await outbox.updateState(m.id, {
      state: "queued",
      attempts: 3,
      nextAttemptAt: new Date("2027-01-01T00:00:00Z"),
      providerMessageId: "pm-9",
      lastError: "boom",
    });
    const fresh = (await outbox.findById(m.id))!;
    expect(fresh.attempts).toBe(3);
    expect(fresh.providerMessageId).toBe("pm-9");
    expect(fresh.lastError).toBe("boom");
    expect(fresh.nextAttemptAt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("claims, redacts, and deletes terminal rows for purge", async () => {
    const m1 = await outbox.insert(newMessage());
    const m2 = await outbox.insert(newMessage());
    await outbox.updateState(m1.id, { state: "delivered" });
    await outbox.updateState(m2.id, { state: "bounced" });

    const future = new Date(Date.now() + 60_000);
    const terminal = await outbox.claimTerminalForPurge(future, 10);
    expect(terminal.length).toBe(2);

    expect(await outbox.redactBatch([m1.id])).toBe(1);
    expect((await outbox.findById(m1.id))!.bodySealed.alg).toBe("redacted");
    // Redacted rows are no longer eligible.
    expect((await outbox.claimTerminalForPurge(future, 10)).length).toBe(1);

    expect(await outbox.deleteBatch([m2.id])).toBe(1);
    expect(await outbox.findById(m2.id)).toBeNull();
    expect(await outbox.redactBatch([])).toBe(0);
    expect(await outbox.deleteBatch([])).toBe(0);
  });

  it("skips a failed row moved to queued before the eligible write", async () => {
    const redactMe = await outbox.insert(newMessage({ state: "failed" }));
    const deleteMe = await outbox.insert(newMessage({ state: "failed" }));
    await outbox.updateState(redactMe.id, { state: "queued" });
    await outbox.updateState(deleteMe.id, { state: "queued" });
    const redactBefore = (await outbox.findById(redactMe.id))!;
    const deleteBefore = (await outbox.findById(deleteMe.id))!;
    const future = new Date(Date.now() + 60_000);

    expect(await outbox.redactBatchIfEligible([redactMe.id], future)).toBe(0);
    expect(await outbox.deleteBatchIfEligible([deleteMe.id], future)).toBe(0);

    const redactAfter = (await outbox.findById(redactMe.id))!;
    const deleteAfter = (await outbox.findById(deleteMe.id))!;
    expect(redactAfter.state).toBe("queued");
    expect(deleteAfter.state).toBe("queued");
    expect(redactAfter.bodySealed).toEqual(redactBefore.bodySealed);
    expect(redactAfter.recipientSealed).toEqual(redactBefore.recipientSealed);
    expect(deleteAfter.bodySealed).toEqual(deleteBefore.bodySealed);
    expect(deleteAfter.recipientSealed).toEqual(deleteBefore.recipientSealed);
  });

  it("redacts or deletes a terminal row older than the cutoff", async () => {
    const redactMe = await outbox.insert(
      newMessage({ state: "failed", subject: "Keep", metadata: { orderId: "9" } }),
    );
    const deleteMe = await outbox.insert(newMessage({ state: "bounced" }));
    await outbox.updateState(redactMe.id, { state: "failed", lastError: "boom" });
    const future = new Date(Date.now() + 60_000);

    expect(await outbox.redactBatchIfEligible([redactMe.id], future)).toBe(1);
    const stored = (await outbox.findById(redactMe.id))!;
    expect(stored.state).toBe("failed");
    expect(stored.bodySealed).toEqual({ alg: "redacted", ciphertext: "" });
    expect(stored.recipientSealed).toEqual({ alg: "redacted", ciphertext: "" });
    expect(stored.recipientHmac).toBe("hmac-1");
    expect(stored.subject).toBe("Keep");
    expect(stored.metadata).toEqual({ orderId: "9" });
    expect(stored.lastError).toBe("boom");

    expect(await outbox.deleteBatchIfEligible([deleteMe.id], future)).toBe(1);
    expect(await outbox.findById(deleteMe.id)).toBeNull();
  });

  it("skips a terminal row whose updatedAt is not before the cutoff", async () => {
    const message = await outbox.insert(newMessage({ state: "delivered" }));
    const stored = (await outbox.findById(message.id))!;

    expect(await outbox.redactBatchIfEligible([message.id], stored.updatedAt)).toBe(0);
    expect(await outbox.deleteBatchIfEligible([message.id], stored.updatedAt)).toBe(0);
    const after = (await outbox.findById(message.id))!;
    expect(after.bodySealed).toEqual(stored.bodySealed);
    expect(after.recipientSealed).toEqual(stored.recipientSealed);
  });

  it("skips sent rows even when updatedAt is old", async () => {
    const message = await outbox.insert(newMessage({ state: "sent" }));
    const stored = (await outbox.findById(message.id))!;
    const future = new Date(Date.now() + 60_000);

    expect(await outbox.redactBatchIfEligible([message.id], future)).toBe(0);
    expect(await outbox.deleteBatchIfEligible([message.id], future)).toBe(0);
    const after = (await outbox.findById(message.id))!;
    expect(after.state).toBe("sent");
    expect(after.bodySealed).toEqual(stored.bodySealed);
  });

  it("does not rewrite a row that is already redacted", async () => {
    const tombstone = { alg: "redacted", ciphertext: "" };
    const message = await outbox.insert(
      newMessage({ state: "failed", bodySealed: tombstone, recipientSealed: tombstone }),
    );
    const before = (await outbox.findById(message.id))!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const future = new Date(Date.now() + 60_000);

    expect(await outbox.redactBatchIfEligible([message.id], future)).toBe(0);
    const after = (await outbox.findById(message.id))!;
    expect(after.updatedAt.toISOString()).toBe(before.updatedAt.toISOString());
    expect(after.bodySealed).toEqual(tombstone);
    expect(after.recipientSealed).toEqual(tombstone);
  });

  it("returns 0 for an empty eligible id list", async () => {
    expect(await outbox.redactBatchIfEligible([], new Date())).toBe(0);
    expect(await outbox.deleteBatchIfEligible([], new Date())).toBe(0);
  });

  it("id-only batch methods still write without the eligibility predicate", async () => {
    const queued = await outbox.insert(newMessage({ state: "queued" }));
    expect(await outbox.redactBatch([queued.id])).toBe(1);
    expect((await outbox.findById(queued.id))!.bodySealed.alg).toBe("redacted");
    const sent = await outbox.insert(newMessage({ state: "sent" }));
    expect(await outbox.deleteBatch([sent.id])).toBe(1);
    expect(await outbox.findById(sent.id)).toBeNull();
  });

  it("counts rows by lifecycle state", async () => {
    const m = await outbox.insert(newMessage());
    await outbox.updateState(m.id, { state: "failed" });
    const counts = await outbox.countByState();
    expect(counts.queued).toBe(0);
    expect(counts.failed).toBe(1);
  });
});

describe("DrizzleSuppressionRepository", () => {
  it("adds idempotently, checks, gets, lists, removes", async () => {
    const repo = new DrizzleSuppressionRepository(db);
    expect(await repo.isSuppressed("h1")).toBe(false);
    const e = await repo.add({ recipientHmac: "h1", reason: "hard_bounce", createdBy: "system", note: "n" });
    expect(e.reason).toBe("hard_bounce");
    expect(e.note).toBe("n");
    // Repeat is idempotent — keeps the original reason.
    const again = await repo.add({ recipientHmac: "h1", reason: "manual", createdBy: "x" });
    expect(again.reason).toBe("hard_bounce");
    expect(await repo.isSuppressed("h1")).toBe(true);
    expect((await repo.get("h1"))?.reason).toBe("hard_bounce");
    expect(await repo.get("missing")).toBeNull();
    expect((await repo.list(10, 0)).length).toBe(1);
    expect(await repo.remove("h1")).toBe(true);
    expect(await repo.remove("h1")).toBe(false);
  });
});

describe("DrizzleAuditRepository", () => {
  it("appends, lists for a message, and purges in batches", async () => {
    const repo = new DrizzleAuditRepository(db);
    const mid = "11111111-1111-1111-1111-111111111111";
    await repo.append({ messageId: mid, eventType: "enqueued", actor: "system", detail: { a: 1 } });
    await repo.append({ messageId: mid, eventType: "dispatch_accepted", actor: "system" });
    await repo.append({ messageId: null, eventType: "key_created", actor: "admin" });

    const events = await repo.listForMessage(mid);
    expect(events.length).toBe(2);
    expect(events[0]!.detail).toEqual({ a: 1 });

    const purged = await repo.purgeOlderThan(new Date(Date.now() + 60_000), 1);
    expect(purged).toBe(3);
    expect((await repo.listForMessage(mid)).length).toBe(0);
  });

  it("waits after a full audit batch when a pause is passed", async () => {
    const repo = new DrizzleAuditRepository(db);
    await repo.append({ messageId: null, eventType: "key_created", actor: "admin" });
    await repo.append({ messageId: null, eventType: "key_revoked", actor: "admin" });
    const started = Date.now();
    const purged = await repo.purgeOlderThan(new Date(Date.now() + 60_000), 1, 25);
    expect(purged).toBe(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });
});

describe("DrizzleApiKeyRepository", () => {
  it("inserts, finds, lists, revokes, touches", async () => {
    const repo = new DrizzleApiKeyRepository(db);
    const k = await repo.insert({ label: "ci", keyHash: "hash-1", scopes: ["messages:send"], expiresAt: null });
    expect(k.scopes).toEqual(["messages:send"]);
    expect((await repo.findByHash("hash-1"))?.id).toBe(k.id);
    expect((await repo.findById(k.id))?.label).toBe("ci");
    expect(await repo.findByHash("nope")).toBeNull();
    expect((await repo.list()).length).toBe(1);

    await repo.touchLastUsed(k.id, new Date("2026-03-01T00:00:00Z"));
    expect((await repo.findById(k.id))?.lastUsedAt?.toISOString()).toBe("2026-03-01T00:00:00.000Z");

    expect(await repo.revoke(k.id, new Date())).toBe(true);
    expect(await repo.revoke(k.id, new Date())).toBe(false); // already revoked
  });
});

describe("DrizzleWebhookEventRepository", () => {
  it("records a verified event", async () => {
    const repo = new DrizzleWebhookEventRepository(db);
    await repo.record({
      provider: "resend",
      type: "delivered",
      providerMessageId: "pm-1",
      recipient: "a@b.com",
      isHardBounce: undefined,
      occurredAt: new Date("2026-01-01T00:00:00Z"),
      raw: { foo: "bar" },
    });
    // No read API on the port; assert it persisted via the underlying table.
    const rows = await (db as any).select().from((await import("../src/adapters/drizzle/schema.js")).webhookEvents);
    expect(rows.length).toBe(1);
    expect(rows[0].raw).toEqual({ foo: "bar" });
    expect(rows[0].recipient).toBeNull();
  });

  it("finds each identity, lists pending rows, and sets disposition", async () => {
    const repo = new DrizzleWebhookEventRepository(db);
    const occurredAt = new Date("2026-02-02T00:00:00.000Z");
    const verifiedAt = new Date("2026-02-02T00:00:05.000Z");
    await repo.record(
      {
        provider: "resend",
        type: "delivered",
        providerMessageId: "pm-id",
        recipient: "a@b.com",
        isHardBounce: false,
        occurredAt,
        providerEventId: "evt-1",
        verifiedAt,
        raw: { a: 1 },
      },
      { disposition: "pending" },
    );
    await repo.record({
      provider: "resend",
      type: "bounced",
      providerMessageId: "pm-legacy",
      raw: {},
    });

    const byEvent = await repo.findByIdentity({
      match: "providerEvent",
      provider: "resend",
      providerEventId: "evt-1",
    });
    expect(byEvent?.disposition).toBe("pending");
    expect(byEvent?.event.providerEventId).toBe("evt-1");
    expect(byEvent?.event.verifiedAt?.toISOString()).toBe(verifiedAt.toISOString());
    expect(byEvent?.event.recipient).toBeUndefined();
    expect(byEvent?.event.isHardBounce).toBe(false);
    expect(byEvent?.messageId).toBeNull();

    const byMessage = await repo.findByIdentity({
      match: "providerMessage",
      provider: "resend",
      providerMessageId: "pm-id",
      type: "delivered",
      occurredAt,
    });
    expect(byMessage?.id).toBe(byEvent?.id);
    expect(
      await repo.findByIdentity({
        match: "providerMessage",
        provider: "resend",
        providerMessageId: "pm-id",
        type: "delivered",
        occurredAt: null,
      }),
    ).toBeNull();
    expect(
      await repo.findByIdentity({
        match: "providerEvent",
        provider: "resend",
        providerEventId: "missing",
      }),
    ).toBeNull();

    const legacy = await repo.findByIdentity({
      match: "settledWithoutEventId",
      provider: "resend",
      providerMessageId: "pm-legacy",
      type: "bounced",
    });
    expect(legacy?.event.providerEventId).toBeUndefined();
    expect(legacy?.event.occurredAt).toBeUndefined();

    const pending = await repo.listPendingByProviderMessageId("pm-id");
    expect(pending).toHaveLength(1);
    await repo.setDisposition(pending[0]!.id, "applied");
    expect(await repo.listPendingByProviderMessageId("pm-id")).toEqual([]);
    expect(
      (
        await repo.findByIdentity({
          match: "providerEvent",
          provider: "resend",
          providerEventId: "evt-1",
        })
      )?.disposition,
    ).toBe("applied");
  });

  it("returns a legacy recipient until deleteOlderThan removes that row", async () => {
    const repo = new DrizzleWebhookEventRepository(db);
    const cutoff = new Date("2026-06-01T00:00:00.000Z");
    await db.insert(webhookEvents).values({
      provider: "resend",
      type: "delivered",
      providerMessageId: "pm-legacy-recipient",
      recipient: "old@example.com",
      raw: { address: "old@example.com" },
      receivedAt: new Date("2026-05-01T00:00:00.000Z"),
      disposition: "applied",
    });
    await db.insert(webhookEvents).values({
      provider: "resend",
      type: "opened",
      providerMessageId: "pm-at-cutoff",
      recipient: "edge@example.com",
      raw: { keep: true },
      receivedAt: cutoff,
      disposition: "pending",
    });

    const legacy = await repo.findByIdentity({
      match: "providerMessage",
      provider: "resend",
      providerMessageId: "pm-legacy-recipient",
      type: "delivered",
      occurredAt: null,
    });
    expect(legacy?.event.recipient).toBe("old@example.com");

    const removed = await repo.deleteOlderThan(cutoff);
    expect(removed).toBe(1);
    expect(
      await repo.findByIdentity({
        match: "providerMessage",
        provider: "resend",
        providerMessageId: "pm-legacy-recipient",
        type: "delivered",
        occurredAt: null,
      }),
    ).toBeNull();
    const kept = await repo.findByIdentity({
      match: "providerMessage",
      provider: "resend",
      providerMessageId: "pm-at-cutoff",
      type: "opened",
      occurredAt: null,
    });
    expect(kept?.event.recipient).toBe("edge@example.com");
    expect(kept?.event.raw).toEqual({ keep: true });
  });
});

describe("DrizzleConfigOverrideRepository", () => {
  it("sets, gets, lists, updates, and deletes overrides", async () => {
    const repo = new DrizzleConfigOverrideRepository(db);
    expect(await repo.getAll()).toEqual([]);

    const row = await repo.set("sendBatchSize", 25, "admin:test");
    expect(row.key).toBe("sendBatchSize");
    expect(row.value).toBe(25);

    expect((await repo.get("sendBatchSize"))?.value).toBe(25);
    expect((await repo.getAll()).length).toBe(1);

    await repo.set("sendBatchSize", 30, "admin:other");
    expect((await repo.get("sendBatchSize"))?.value).toBe(30);

    await repo.delete("sendBatchSize");
    expect(await repo.get("sendBatchSize")).toBeNull();
  });
});

describe("Drizzle outbox seal migration", () => {
  const suite = "ml-kem-768-hkdf-sha256-aes-256-gcm";

  function pqSeal(label: string): Sealed {
    return {
      alg: suite,
      ciphertext: Buffer.from(label).toString("base64"),
      iv: Buffer.alloc(12, 7).toString("base64"),
      tag: Buffer.alloc(16, 8).toString("base64"),
      kemCiphertext: Buffer.alloc(1088, 9).toString("base64"),
      pqVersion: 1,
      keyId: "active:primary",
      bound: true,
    };
  }

  it("stores kemCiphertext and pqVersion in the existing JSON columns", async () => {
    const body = pqSeal("body-label");
    const recipient = pqSeal("recipient-label");
    const message = await outbox.insert(newMessage({ bodySealed: body, recipientSealed: recipient }));
    const stored = (await outbox.findById(message.id))!;
    expect(stored.bodySealed).toMatchObject({
      alg: suite,
      kemCiphertext: (body as Sealed & { kemCiphertext: string }).kemCiphertext,
      pqVersion: 1,
      bound: true,
      keyId: "active:primary",
    });
    expect(stored.recipientSealed).toMatchObject({ alg: suite, pqVersion: 1 });
    expect(JSON.stringify(stored.bodySealed)).not.toContain("body-label");
  });

  it("pages by id and compare-and-swaps only the seals", async () => {
    const firstId = "00000000-0000-4000-8000-0000000000a1";
    const secondId = "00000000-0000-4000-8000-0000000000a2";
    const thirdId = "00000000-0000-4000-8000-0000000000a3";
    await outbox.insert(newMessage({ id: secondId, idempotencyKey: "seal-b" }));
    await outbox.insert(newMessage({ id: firstId, idempotencyKey: "seal-a", state: "sending" }));
    await outbox.insert(newMessage({ id: thirdId, idempotencyKey: "seal-c" }));

    const page = await outbox.listSealsForMigration({ limit: 2 });
    expect(page.map((row) => row.id)).toEqual([firstId, secondId]);
    const next = await outbox.listSealsForMigration({ afterId: secondId, limit: 10 });
    expect(next.map((row) => row.id)).toEqual([thirdId]);

    const target = (await outbox.findById(secondId))!;
    const replacementRecipient = pqSeal("next-recipient");
    const replacementBody = pqSeal("next-body");
    await db.execute(sql`
      update outpost_outbox
      set recipient_hmac = 'hmac-kept', subject = 'kept subject', metadata = '{"orderId":"kept"}'::jsonb
      where id = ${secondId}
    `);
    const wrote = await outbox.replaceSealsIfUnchanged(
      secondId,
      { recipientSealed: replacementRecipient, bodySealed: replacementBody },
      {
        updatedAt: target.updatedAt,
        recipientSealed: target.recipientSealed,
        bodySealed: target.bodySealed,
      },
    );
    expect(wrote).toBe(true);
    const after = (await outbox.findById(secondId))!;
    expect(after.recipientSealed).toMatchObject({ alg: suite, keyId: "active:primary" });
    expect(after.bodySealed).toMatchObject({ alg: suite, bound: true });
    expect(after.recipientHmac).toBe("hmac-kept");
    expect(after.subject).toBe("kept subject");
    expect(after.metadata).toEqual({ orderId: "kept" });
    expect(after.state).toBe("queued");
    expect(after.attempts).toBe(0);
    expect(after.lastError).toBeNull();
    expect(after.idempotencyKey).toBe("seal-b");

    const lost = await outbox.replaceSealsIfUnchanged(
      secondId,
      { recipientSealed: pqSeal("ignored-recipient"), bodySealed: pqSeal("ignored-body") },
      {
        updatedAt: target.updatedAt,
        recipientSealed: target.recipientSealed,
        bodySealed: target.bodySealed,
      },
    );
    expect(lost).toBe(false);
    expect((await outbox.findById(secondId))!.bodySealed).toEqual(after.bodySealed);

    const beforeWrite = (await outbox.findById(thirdId))!;
    await outbox.updateState(thirdId, { state: "failed", lastError: "writer-won" });
    const concurrent = (await outbox.findById(thirdId))!;
    const stale = await outbox.replaceSealsIfUnchanged(
      thirdId,
      { recipientSealed: replacementRecipient, bodySealed: replacementBody },
      {
        updatedAt: beforeWrite.updatedAt,
        recipientSealed: beforeWrite.recipientSealed,
        bodySealed: beforeWrite.bodySealed,
      },
    );
    expect(stale).toBe(false);
    const kept = (await outbox.findById(thirdId))!;
    expect(kept.state).toBe("failed");
    expect(kept.lastError).toBe("writer-won");
    expect(kept.bodySealed).toEqual(concurrent.bodySealed);
    expect(kept.recipientSealed).toEqual(concurrent.recipientSealed);
  });
});
