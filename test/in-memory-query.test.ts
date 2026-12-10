import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createOutpost } from "../src/create-outpost.js";
import { FakeEmailProvider } from "../src/adapters/providers/fake.js";
import { createObservabilityService } from "../src/modules/admin/services/observability-service.js";
import {
  InMemoryApiKeyRepository,
  InMemoryAuditRepository,
  InMemoryOutboxRepository,
  InMemoryWebhookEventRepository,
  inMemoryRepositories,
} from "../src/testing/index.js";
import type { NewMessage } from "../src/ports/repositories.js";

const HMAC_KEY = "test-key-at-least-16-bytes-long-aaaa";
const seal = { alg: "plain", ciphertext: "YQ==", iv: undefined };

function row(overrides: Partial<NewMessage> = {}): NewMessage {
  return {
    idempotencyKey: "idem-1",
    recipientHmac: "hmac-1",
    recipientSealed: seal,
    bodySealed: seal,
    subject: "Subject",
    templateId: null,
    templateVersion: null,
    provider: "fake",
    metadata: {},
    state: "queued",
    scheduledFor: null,
    nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

describe("in-memory repository queries", () => {
  it("filters, claims, and refuses a seal that no longer matches", async () => {
    const clock = new Date("2026-01-02T00:00:00.000Z");
    const outbox = new InMemoryOutboxRepository(() => clock);
    const due = await outbox.insert(row({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }));
    const later = await outbox.insert(
      row({
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        idempotencyKey: "idem-2",
        recipientHmac: "hmac-2",
        provider: "other",
        state: "sent",
        scheduledFor: new Date("2026-02-01T00:00:00.000Z"),
        nextAttemptAt: new Date("2026-01-03T00:00:00.000Z"),
      }),
    );
    await outbox.updateState(later.id, { state: "sending", providerMessageId: "prov-1", attempts: 1 });
    expect(await outbox.findByProviderMessageId("missing")).toBeNull();
    expect((await outbox.findByProviderMessageId("prov-1"))?.id).toBe(later.id);
    const page = await outbox.list({
      state: "queued",
      recipientHmac: "hmac-1",
      provider: "fake",
      createdAfter: new Date("2026-01-01T00:00:00.000Z"),
      createdBefore: new Date("2026-01-03T00:00:00.000Z"),
      offset: 0,
      limit: 10,
    });
    expect(page.map((message) => message.id)).toEqual([due.id]);
    expect((await outbox.list({})).map((message) => message.id)).toContain(due.id);
    const queued = (await outbox.findById(due.id))!;
    expect(
      await outbox.replaceSealsIfUnchanged(
        queued.id,
        {
          recipientSealed: { alg: "plain", ciphertext: "bmV4dA==", iv: undefined },
          bodySealed: queued.bodySealed,
        },
        {
          updatedAt: queued.updatedAt,
          recipientSealed: { ...queued.recipientSealed, iv: undefined },
          bodySealed: { ...queued.bodySealed, iv: undefined },
        },
      ),
    ).toBe(true);
    expect(await outbox.updateStateWhileSending(due.id, { state: "sent" }, { updatedAt: due.updatedAt })).toBe(false);
    await outbox.updateState("missing", { state: "failed" });

    const future = new Date("2026-03-01T00:00:00.000Z");
    await outbox.insert(
      row({
        idempotencyKey: "idem-3",
        scheduledFor: future,
        nextAttemptAt: clock,
      }),
    );
    const claimed = await outbox.claimBatchForSending(10, clock, new Date("2026-01-01T00:00:00.000Z"));
    expect(claimed.map((message) => message.id)).toContain(due.id);
    expect(claimed.some((message) => message.scheduledFor?.getTime() === future.getTime())).toBe(false);

    const stored = (await outbox.findById(due.id))!;
    expect(
      await outbox.replaceSealsIfUnchanged(
        stored.id,
        { recipientSealed: seal, bodySealed: { alg: "plain", ciphertext: "Yg==" } },
        { updatedAt: new Date(0), recipientSealed: stored.recipientSealed, bodySealed: stored.bodySealed },
      ),
    ).toBe(false);
    expect(await outbox.redactBatch(["missing"])).toBe(0);
    expect(await outbox.deleteBatch(["missing"])).toBe(0);
    expect(await outbox.redactBatchIfEligible([], clock)).toBe(0);
    expect(await outbox.deleteBatchIfEligible([due.id], new Date("2020-01-01T00:00:00.000Z"))).toBe(0);
    const migrated = await outbox.listSealsForMigration({ limit: 10, afterId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    expect(migrated.length).toBeGreaterThan(0);
  });

  it("purges audit rows in a full batch and ignores a missing api key", async () => {
    const audit = new InMemoryAuditRepository(() => new Date("2026-01-01T00:00:00.000Z"));
    const first = await audit.append({ messageId: null, eventType: "suppressed", actor: "admin" });
    await audit.append({
      messageId: first.messageId,
      eventType: "unsuppressed",
      actor: "admin",
      detail: { ok: true },
    });
    await audit.append({ messageId: null, eventType: "suppressed", actor: "admin" });
    expect(await audit.purgeOlderThan(new Date("2026-02-01T00:00:00.000Z"), 2, 0)).toBe(3);
    expect(await audit.listForMessage("none")).toEqual([]);

    const keys = new InMemoryApiKeyRepository();
    const created = await keys.insert({
      label: "ci",
      keyHash: "hash-1",
      scopes: ["messages:send"],
      expiresAt: null,
    });
    expect(await keys.findByHash("missing")).toBeNull();
    expect(await keys.findById("missing")).toBeNull();
    expect(await keys.revoke("missing", new Date())).toBe(false);
    expect(await keys.revoke(created.id, new Date("2026-01-02T00:00:00.000Z"))).toBe(true);
    expect(await keys.revoke(created.id, new Date("2026-01-03T00:00:00.000Z"))).toBe(false);
    await keys.touchLastUsed("missing", new Date());
    await keys.touchLastUsed(created.id, new Date("2026-01-04T00:00:00.000Z"));
    expect((await keys.findById(created.id))?.lastUsedAt?.toISOString()).toBe("2026-01-04T00:00:00.000Z");
  });

  it("matches webhook identity and drops only the rows older than the cutoff", async () => {
    const now = new Date("2026-01-02T00:00:00.000Z");
    const webhooks = new InMemoryWebhookEventRepository(() => now);
    const occurredAt = new Date("2026-01-01T00:00:00.000Z");
    await webhooks.record({
      provider: "fake",
      type: "delivered",
      providerMessageId: "m-1",
      providerEventId: "evt-1",
      recipient: "hidden@example.com",
      occurredAt,
      raw: {},
    });
    await webhooks.record(
      {
        provider: "fake",
        type: "bounced",
        providerMessageId: "m-2",
        occurredAt,
        raw: {},
      },
      { disposition: "applied" },
    );
    expect(await webhooks.findByIdentity({ match: "providerEvent", provider: "other", providerEventId: "evt-1" })).toBeNull();
    expect(
      (await webhooks.findByIdentity({ match: "providerEvent", provider: "fake", providerEventId: "evt-1" }))?.disposition,
    ).toBe("pending");
    expect(
      await webhooks.findByIdentity({
        match: "providerMessage",
        provider: "fake",
        providerMessageId: "m-2",
        type: "bounced",
        occurredAt: null,
      }),
    ).toBeNull();
    expect(
      await webhooks.findByIdentity({
        match: "providerMessage",
        provider: "fake",
        providerMessageId: "m-2",
        type: "bounced",
        occurredAt,
      }),
    ).not.toBeNull();
    expect(
      await webhooks.findByIdentity({
        match: "settledWithoutEventId",
        provider: "fake",
        providerMessageId: "m-1",
        type: "delivered",
      }),
    ).toBeNull();
    expect(
      await webhooks.findByIdentity({
        match: "settledWithoutEventId",
        provider: "fake",
        providerMessageId: "m-2",
        type: "bounced",
      }),
    ).not.toBeNull();
    const verifiedAt = new Date("2026-01-01T12:00:00.000Z");
    await webhooks.record({
      provider: "fake",
      type: "opened",
      providerMessageId: "m-3",
      verifiedAt,
      isHardBounce: false,
      raw: {},
    });
    expect(
      await webhooks.findByIdentity({
        match: "providerMessage",
        provider: "fake",
        providerMessageId: "m-3",
        type: "opened",
        occurredAt: verifiedAt,
      }),
    ).toBeNull();
    expect(
      (
        await webhooks.findByIdentity({
          match: "settledWithoutEventId",
          provider: "fake",
          providerMessageId: "m-3",
          type: "opened",
        })
      )?.event.verifiedAt?.toISOString(),
    ).toBe(verifiedAt.toISOString());
    await webhooks.setDisposition("missing", "rejected");
    expect(await webhooks.deleteOlderThan(new Date("2026-01-03T00:00:00.000Z"))).toBe(3);
    expect(webhooks.events).toHaveLength(0);
  });
});

describe("coverage paths the v8 remapper now counts", () => {
  it("counts every worker outcome and accepts a base64 symmetric key", async () => {
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      encryption: { mode: "symmetric", key: randomBytes(32).toString("base64"), keyId: "string-key" },
    });
    const service = createObservabilityService(outpost);
    const summary = service.recordWorkerRun(4, [
      { kind: "sent", providerMessageId: "p1" },
      { kind: "retry", nextAttemptAt: new Date() },
      { kind: "failed", reason: "no" },
      { kind: "rate_limited", nextAttemptAt: new Date() },
      { kind: "skipped", reason: "claim lost" },
    ]);
    expect(summary).toMatchObject({ claimed: 4, sent: 1, retried: 1, failed: 1, rateLimited: 1 });
    const sent = await outpost.send({
      idempotencyKey: "string-key-mail",
      to: "string@example.com",
      subject: "S",
      text: "body",
    });
    await outpost.tickSend();
    expect((await outpost.get(sent.id)).state).toBe("sent");
  });
});
