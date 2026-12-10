import { describe, it, expect, beforeEach } from "vitest";
import {
  createOutpost,
  ProviderError,
  type DispatchableMessage,
  type EmailProvider,
  type Encryptor,
  type OutboxRepository,
  type Outpost,
  type ProviderReceipt,
  type RawWebhook,
  type Telemetry,
  type WebhookEvent,
} from "../src/index.js";
import {
  inMemoryRepositories,
  InMemoryOutboxRepository,
  FakeEmailProvider,
  FakeClock,
} from "../src/testing/index.js";
import type { NewMessage } from "../src/index.js";

/**
 * Throws whatever the test supplies. Distinct from FakeEmailProvider so these
 * cases can throw plain objects and Error-like values, not only ProviderError.
 */
class ScriptedEmailProvider implements EmailProvider {
  readonly name = "scripted";
  calls = 0;
  readonly sent: DispatchableMessage[] = [];

  constructor(private readonly failure?: () => unknown) {}

  async send(msg: DispatchableMessage): Promise<ProviderReceipt> {
    this.calls += 1;
    if (this.failure) throw this.failure();
    this.sent.push(msg);
    return { providerMessageId: `scripted-${this.calls}` };
  }

  async verifyWebhook(_req: RawWebhook): Promise<WebhookEvent> {
    throw new Error("scripted provider does not accept webhooks");
  }
}

class RecordingTelemetry implements Telemetry {
  readonly counters: { name: string; value: number; attrs?: Record<string, unknown> }[] = [];

  async span<T>(_name: string, _attrs: Record<string, unknown>, fn: () => Promise<T>): Promise<T> {
    return fn();
  }

  counter(name: string, value: number, attrs?: Record<string, unknown>): void {
    this.counters.push({ name, value, attrs });
  }

  gauge(): void {}
}

const HMAC_KEY = "test-key-at-least-16-bytes-long-aaaa";

function setup(opts?: { failNext?: "transient" | "permanent" }) {
  const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
  const repos = inMemoryRepositories(clock);
  const provider = new FakeEmailProvider();
  if (opts?.failNext) provider.failNext(opts.failNext);
  const outpost = createOutpost({
    repositories: repos,
    providers: [provider],
    recipientHmacKey: HMAC_KEY,
    clock,
    retry: { maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 10000 },
    random: () => 0.5, // deterministic jitter
  });
  return { outpost, provider, clock, repos };
}

/**
 * Local wiring that omits `retry`, so the default budget applies
 * (maxAttempts 5, baseDelayMs 30000). The shared setup() above forces 3.
 */
function setupScripted(options?: {
  failure?: () => unknown;
  encryption?: { sealEncryptor: Encryptor; openEncryptor: Encryptor };
}) {
  const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
  const repos = inMemoryRepositories(clock);
  const provider = new ScriptedEmailProvider(options?.failure);
  const outpost = createOutpost({
    repositories: repos,
    providers: [provider],
    recipientHmacKey: HMAC_KEY,
    clock,
    random: () => 0.5,
    ...(options?.encryption ? { encryption: options.encryption } : {}),
  });
  return { outpost, provider, clock, repos };
}

function outboxWithoutEnqueueAudit(inner: InMemoryOutboxRepository): OutboxRepository {
  return {
    insert: (msg) => inner.insert(msg),
    findById: (id) => inner.findById(id),
    findByIdempotencyKey: (key) => inner.findByIdempotencyKey(key),
    findByProviderMessageId: (id) => inner.findByProviderMessageId(id),
    list: (query) => inner.list(query),
    countByState: () => inner.countByState(),
    claimBatchForSending: (limit, now, reclaimBefore) => inner.claimBatchForSending(limit, now, reclaimBefore),
    updateState: (id, patch) => inner.updateState(id, patch),
    claimTerminalForPurge: (olderThan, limit) => inner.claimTerminalForPurge(olderThan, limit),
    redactBatch: (ids) => inner.redactBatch(ids),
    deleteBatch: (ids) => inner.deleteBatch(ids),
  };
}

async function auditEventTypes(repos: ReturnType<typeof inMemoryRepositories>, id: string) {
  const events = await repos.audit.listForMessage(id);
  return events.map((event) => event.eventType);
}

async function expectFirstTickRequeue(
  outpost: Outpost,
  repos: ReturnType<typeof inMemoryRepositories>,
  id: string,
) {
  const msg = await outpost.get(id);
  expect(msg.state).toBe("queued");
  expect(msg.attempts).toBe(1);
  expect(msg.state).not.toBe("failed");
  const types = await auditEventTypes(repos, id);
  expect(types).toContain("retry_scheduled");
  expect(types).not.toContain("dead_lettered");
  return msg;
}

describe("dispatch lease", () => {
  it("keeps sent when the accept audit fails and does not send again", async () => {
    const { outpost, provider, repos } = setupScripted();
    const append = repos.audit.append.bind(repos.audit);
    repos.audit.append = async (event) => {
      if (event.eventType === "dispatch_accepted") throw new Error("audit down");
      return append(event);
    };

    const { id } = await outpost.send({
      idempotencyKey: "audit-after-accept",
      to: "lease@example.com",
      subject: "Lease",
      text: "body",
    });
    const first = await outpost.tickSend();
    expect(first.outcomes).toEqual([{ kind: "sent", providerMessageId: "scripted-1" }]);
    expect(provider.calls).toBe(1);

    const stored = (await repos.outbox.findById(id))!;
    expect(stored.state).toBe("sent");
    expect(stored.providerMessageId).toBe("scripted-1");
    expect(stored.attempts).toBe(0);
    const types = await auditEventTypes(repos, id);
    expect(types).not.toContain("retry_scheduled");
    expect(types).not.toContain("dispatch_accepted");

    const second = await outpost.tickSend();
    expect(second.claimed).toBe(0);
    expect(provider.calls).toBe(1);
  });

  it("does not let a stale claim overwrite a newer state after the provider accepts", async () => {
    const { outpost, provider, repos } = setupScripted();
    const { id } = await outpost.send({
      idempotencyKey: "stale-after-accept",
      to: "stale@example.com",
      subject: "Stale",
      text: "body",
    });
    const write = repos.outbox.updateStateWhileSending!.bind(repos.outbox);
    repos.outbox.updateStateWhileSending = async (messageId, patch, claim) => {
      if (patch.state === "sent") {
        const row = repos.outbox.messages.get(messageId)!;
        row.state = "delivered";
        row.updatedAt = new Date(row.updatedAt.getTime() + 1);
      }
      return write(messageId, patch, claim);
    };

    const tick = await outpost.tickSend();
    expect(tick.outcomes).toEqual([{ kind: "skipped", reason: "claim lost" }]);
    expect(provider.calls).toBe(1);
    const stored = (await repos.outbox.findById(id))!;
    expect(stored.state).toBe("delivered");
    expect(stored.providerMessageId).toBeNull();
    expect(await auditEventTypes(repos, id)).not.toContain("retry_scheduled");
  });

  it("does not let a stale claim write suppressed after the row moves on", async () => {
    const { outpost, provider, repos } = setupScripted();
    const to = "stale-suppress@example.com";
    const { id } = await outpost.send({
      idempotencyKey: "stale-suppress",
      to,
      subject: "Stale",
      text: "body",
    });
    await outpost.suppress(to, "manual");
    const write = repos.outbox.updateStateWhileSending!.bind(repos.outbox);
    repos.outbox.updateStateWhileSending = async (messageId, patch, claim) => {
      if (patch.state === "suppressed") {
        const row = repos.outbox.messages.get(messageId)!;
        row.state = "delivered";
        row.updatedAt = new Date(row.updatedAt.getTime() + 1);
      }
      return write(messageId, patch, claim);
    };

    const tick = await outpost.tickSend();
    expect(tick.outcomes).toEqual([{ kind: "skipped", reason: "claim lost" }]);
    expect(provider.calls).toBe(0);
    const stored = (await repos.outbox.findById(id))!;
    expect(stored.state).toBe("delivered");
    expect(stored.providerMessageId).toBeNull();
    const types = await auditEventTypes(repos, id);
    expect(types).not.toContain("suppressed");
    expect(types).not.toContain("retry_scheduled");
  });

  it("does not suppress on a newer sending timestamp than the claim", async () => {
    const { outpost, provider, repos } = setupScripted();
    const to = "stale-sending-suppress@example.com";
    const { id } = await outpost.send({
      idempotencyKey: "stale-sending-suppress",
      to,
      subject: "Stale sending",
      text: "body",
    });
    await outpost.suppress(to, "manual");
    const find = repos.outbox.findById.bind(repos.outbox);
    let bumped = false;
    repos.outbox.findById = async (messageId) => {
      const row = repos.outbox.messages.get(messageId);
      if (row?.state === "sending" && !bumped) {
        row.updatedAt = new Date(row.updatedAt.getTime() + 1);
        bumped = true;
      }
      return find(messageId);
    };
    const write = repos.outbox.updateStateWhileSending!.bind(repos.outbox);
    let claimMs: number | null = null;
    let storedMs: number | null = null;
    repos.outbox.updateStateWhileSending = async (messageId, patch, claim) => {
      if (patch.state === "suppressed") {
        claimMs = claim.updatedAt.getTime();
        storedMs = repos.outbox.messages.get(messageId)!.updatedAt.getTime();
      }
      return write(messageId, patch, claim);
    };

    const tick = await outpost.tickSend();
    expect(bumped).toBe(true);
    expect(claimMs).not.toBeNull();
    expect(claimMs).not.toBe(storedMs);
    expect(tick.outcomes).toEqual([{ kind: "skipped", reason: "claim lost" }]);
    expect(provider.calls).toBe(0);
    const stored = repos.outbox.messages.get(id)!;
    expect(stored.state).toBe("sending");
    const types = await auditEventTypes(repos, id);
    expect(types).not.toContain("suppressed");
    expect(types).not.toContain("retry_scheduled");
  });

  it("keeps suppressed when the suppressed audit fails and does not send again", async () => {
    const { outpost, provider, repos } = setupScripted();
    const append = repos.audit.append.bind(repos.audit);
    repos.audit.append = async (event) => {
      if (event.eventType === "suppressed" && event.messageId !== null) throw new Error("audit down");
      return append(event);
    };

    const to = "audit-suppress@example.com";
    const { id } = await outpost.send({
      idempotencyKey: "audit-after-suppress",
      to,
      subject: "Audit",
      text: "body",
    });
    await outpost.suppress(to, "manual");

    const first = await outpost.tickSend();
    expect(first.outcomes).toEqual([{ kind: "skipped", reason: "recipient suppressed" }]);
    expect(provider.calls).toBe(0);
    const stored = (await repos.outbox.findById(id))!;
    expect(stored.state).toBe("suppressed");

    const second = await outpost.tickSend();
    expect(second.claimed).toBe(0);
    expect(provider.calls).toBe(0);
  });

  it("treats a thrown suppressed write as a lost claim", async () => {
    const { outpost, provider, repos } = setupScripted();
    const to = "write-suppress@example.com";
    const { id } = await outpost.send({
      idempotencyKey: "suppress-write-throws",
      to,
      subject: "Write",
      text: "body",
    });
    await outpost.suppress(to, "manual");
    const write = repos.outbox.updateStateWhileSending!.bind(repos.outbox);
    repos.outbox.updateStateWhileSending = async (messageId, patch, claim) => {
      if (patch.state === "suppressed") throw new Error("suppressed write failed");
      return write(messageId, patch, claim);
    };

    const tick = await outpost.tickSend();
    expect(tick.outcomes).toEqual([{ kind: "skipped", reason: "claim lost" }]);
    expect(provider.calls).toBe(0);
    const stored = (await repos.outbox.findById(id))!;
    expect(stored.state).toBe("sending");
    const types = await auditEventTypes(repos, id);
    expect(types).not.toContain("suppressed");
    expect(types).not.toContain("retry_scheduled");
  });

  it("honors staleSendingLeaseMs from createOutpost and keeps the default", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const tuned = createOutpost({
      repositories: inMemoryRepositories(clock),
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
      staleSendingLeaseMs: 1000,
    });
    expect(tuned.deps.config.staleSendingLeaseMs).toBe(1000);

    const { outpost } = setup();
    expect(outpost.deps.config.staleSendingLeaseMs).toBe(300_000);
  });
});

describe("ingestion + idempotency", () => {
  it("persists a queued message", async () => {
    const { outpost } = setup();
    const r = await outpost.send({
      idempotencyKey: "k1",
      to: "alice@example.com",
      subject: "Hi",
      text: "hello",
    });
    expect(r.state).toBe("queued");
    expect(r.deduplicated).toBe(false);
  });

  it("dedupes a repeated idempotency key (no duplicate send)", async () => {
    const { outpost, repos } = setup();
    await outpost.send({ idempotencyKey: "dup", to: "a@example.com", subject: "S", text: "t" });
    const second = await outpost.send({
      idempotencyKey: "dup",
      to: "a@example.com",
      subject: "S",
      text: "t",
    });
    expect(second.deduplicated).toBe(true);
    expect(repos.outbox.messages.size).toBe(1);
  });

  it("rejects header injection in the subject", async () => {
    const { outpost } = setup();
    await expect(
      outpost.send({ idempotencyKey: "x", to: "a@example.com", subject: "Hi\r\nBcc: evil@x.com", text: "t" }),
    ).rejects.toThrow(/header injection/i);
  });

  it("leaves no row and no audit when the enqueue audit throws", async () => {
    const { outpost, repos } = setup();
    repos.audit.append = async () => {
      throw new Error("audit down");
    };
    await expect(
      outpost.send({
        idempotencyKey: "audit-fail",
        to: "alice@example.com",
        subject: "Hi",
        text: "hello",
      }),
    ).rejects.toThrow(/audit down/);
    expect(await repos.outbox.findByIdempotencyKey("audit-fail")).toBeNull();
    expect(repos.audit.events).toEqual([]);
    expect(repos.outbox.messages.size).toBe(0);
  });

  it("leaves no row when the enqueue audit throws for a suppressed recipient", async () => {
    const { outpost, repos } = setup();
    await outpost.suppress("blocked@example.com", "manual");
    const auditsBefore = repos.audit.events.length;
    repos.audit.append = async () => {
      throw new Error("audit down");
    };
    await expect(
      outpost.send({
        idempotencyKey: "audit-fail-suppressed",
        to: "blocked@example.com",
        subject: "Hi",
        text: "hello",
      }),
    ).rejects.toThrow(/audit down/);
    expect(await repos.outbox.findByIdempotencyKey("audit-fail-suppressed")).toBeNull();
    expect(repos.outbox.messages.size).toBe(0);
    expect(repos.audit.events).toHaveLength(auditsBefore);
    expect(repos.audit.events.every((event) => event.messageId === null)).toBe(true);
  });

  it("records one outbox row and one enqueued audit", async () => {
    const { outpost, repos } = setup();
    const sent = await outpost.send({
      idempotencyKey: "audit-ok",
      to: "alice@example.com",
      subject: "Hi",
      text: "hello",
    });
    expect(sent.deduplicated).toBe(false);
    expect(repos.outbox.messages.size).toBe(1);
    const events = await repos.audit.listForMessage(sent.id);
    expect(events.map((event) => event.eventType)).toEqual(["enqueued"]);
  });

  it("keeps the row when a repository without insertWithEnqueueAudit fails the audit append", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    repos.audit.append = async () => {
      throw new Error("audit down");
    };
    const outpost = createOutpost({
      repositories: {
        ...repos,
        outbox: outboxWithoutEnqueueAudit(repos.outbox),
      },
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
    });
    await expect(
      outpost.send({
        idempotencyKey: "audit-left",
        to: "alice@example.com",
        subject: "Hi",
        text: "hello",
      }),
    ).rejects.toThrow(/audit down/);
    expect(await repos.outbox.findByIdempotencyKey("audit-left")).not.toBeNull();
  });

  it("records suppressed recipients without queuing", async () => {
    const { outpost, provider } = setup();
    await outpost.suppress("blocked@example.com", "manual");
    const r = await outpost.send({
      idempotencyKey: "s1",
      to: "blocked@example.com",
      subject: "S",
      text: "t",
    });
    expect(r.state).toBe("suppressed");
    const tick = await outpost.tickSend();
    expect(tick.claimed).toBe(0);
    expect(provider.sent).toEqual([]);
  });
});

describe("dispatch pipeline", () => {
  it("sends a queued message via the provider", async () => {
    const { outpost, provider } = setup();
    const { id } = await outpost.send({
      idempotencyKey: "d1",
      to: "bob@example.com",
      subject: "S",
      text: "body",
    });
    const report = await outpost.tickSend();
    expect(report.claimed).toBe(1);
    expect(provider.sent).toHaveLength(1);
    const msg = await outpost.get(id);
    expect(msg.state).toBe("sent");
    expect(msg.providerMessageId).toBe("fake-1");
  });

  it("suppresses a queued message at dispatch before decrypt or send", async () => {
    const { outpost, provider, repos } = setup();
    const to = "later@example.com";
    const { id } = await outpost.send({
      idempotencyKey: "dispatch-suppress",
      to,
      subject: "S",
      text: "body",
    });
    await outpost.suppress(to, "manual");

    const open = outpost.deps.openEncryptor.open.bind(outpost.deps.openEncryptor);
    let opened = 0;
    outpost.deps.openEncryptor.open = async (sealed) => {
      opened += 1;
      return open(sealed);
    };
    const add = repos.suppressions.add.bind(repos.suppressions);
    let suppressionAdds = 0;
    repos.suppressions.add = async (entry) => {
      suppressionAdds += 1;
      return add(entry);
    };

    const report = await outpost.tickSend();
    expect(report.outcomes).toEqual([{ kind: "skipped", reason: "recipient suppressed" }]);
    expect(provider.sent).toEqual([]);
    expect(opened).toBe(0);
    expect(suppressionAdds).toBe(0);

    const msg = await outpost.get(id);
    expect(msg.state).toBe("suppressed");
    expect(msg.attempts).toBe(0);
    expect(msg.providerMessageId).toBeNull();
    expect(msg.lastError).toBeNull();

    const events = await repos.audit.listForMessage(id);
    const types = events.map((event) => event.eventType);
    expect(types).toContain("enqueued");
    expect(types).toContain("suppressed");
    expect(types).not.toContain("dispatch_accepted");
    const suppressed = events.filter((event) => event.eventType === "suppressed");
    expect(suppressed).toHaveLength(1);
    expect(suppressed[0]!.actor).toBe("system:dispatch");
    expect(suppressed[0]!.detail).toEqual({ reason: "recipient_on_suppression_list" });
  });

  it("decrypts the body and recipient before dispatch", async () => {
    const { outpost, provider } = setup();
    await outpost.send({ idempotencyKey: "d2", to: "carol@example.com", subject: "S", html: "<p>hi</p>" });
    await outpost.tickSend();
    expect(provider.sent[0]!.message.to).toBe("carol@example.com");
    expect(provider.sent[0]!.message.body.html).toContain("hi");
  });

  it("retries a transient failure with backoff, then succeeds", async () => {
    const { outpost, provider, clock } = setup({ failNext: "transient" });
    const { id } = await outpost.send({ idempotencyKey: "r1", to: "d@example.com", subject: "S", text: "t" });
    await outpost.tickSend(); // fails transiently → back to queued
    let msg = await outpost.get(id);
    expect(msg.state).toBe("queued");
    expect(msg.attempts).toBe(1);

    clock.advance(60_000); // wait out the backoff
    await outpost.tickSend(); // succeeds
    msg = await outpost.get(id);
    expect(msg.state).toBe("sent");
    expect(provider.sent).toHaveLength(1);
  });

  it("sends after an MX lookup failure when the next lookup succeeds", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    let calls = 0;
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      random: () => 0.5,
      retry: { maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 10000 },
      domainValidation: { mx: true },
      mxResolver: {
        async resolveMx() {
          calls += 1;
          if (calls === 1) throw new Error("dns down");
          return ["mx.example.com"];
        },
      },
    });
    const { id } = await outpost.send({
      idempotencyKey: "mx-retry",
      to: "person@example.com",
      subject: "S",
      text: "t",
    });

    await outpost.tickSend();
    let msg = await outpost.get(id);
    expect(msg.state).toBe("queued");
    expect(msg.attempts).toBe(1);
    expect(provider.sent).toHaveLength(0);

    clock.advance(60_000);
    await outpost.tickSend();
    msg = await outpost.get(id);
    expect(msg.state).toBe("sent");
    expect(provider.sent).toHaveLength(1);
    expect(calls).toBe(2);
  });

  it("requeues a rate-limited send without counting an attempt or calling the provider", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      random: () => 0.5,
      rateLimits: {
        global: { max: 5, windowMs: 60_000 },
        perRecipientDomain: { max: 0, windowMs: 60_000 },
      },
    });
    const { id } = await outpost.send({
      idempotencyKey: "rate-1",
      to: "person@example.com",
      subject: "S",
      text: "t",
    });
    const tick = await outpost.tickSend();
    expect(tick.outcomes[0]?.kind).toBe("rate_limited");
    const msg = await outpost.get(id);
    expect(msg.state).toBe("queued");
    expect(msg.attempts).toBe(0);
    expect(provider.sent).toHaveLength(0);
  });

  it("still sends through a limiter that only implements acquire", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    let calls = 0;
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      rateLimiter: {
        async acquire() {
          calls += 1;
          return true;
        },
      },
    });
    await outpost.send({
      idempotencyKey: "rate-acquire-only",
      to: "person@example.com",
      subject: "S",
      text: "t",
    });
    const tick = await outpost.tickSend();
    expect(tick.outcomes[0]?.kind).toBe("sent");
    expect(calls).toBe(3);
    expect(provider.sent).toHaveLength(1);
  });

  it("dead-letters a permanent failure immediately", async () => {
    const { outpost } = setup({ failNext: "permanent" });
    const { id } = await outpost.send({ idempotencyKey: "p1", to: "e@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    const msg = await outpost.get(id);
    expect(msg.state).toBe("failed");
    expect(msg.attempts).toBe(0);
    expect(msg.lastError).toMatch(/permanent/);
  });

  it("dead-letters a plain permanent pair on the first tick", async () => {
    const reason = "recipient rejected";
    const { outpost, repos } = setupScripted({
      failure: () => ({ errorClass: "permanent", code: "provider_permanent", message: reason }),
    });
    const { id } = await outpost.send({ idempotencyKey: "perm-plain", to: "e@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    const msg = await outpost.get(id);
    expect(msg.state).toBe("failed");
    expect(msg.attempts).toBe(0);
    expect(msg.lastError).toBe(reason);
    expect(msg.lastError?.startsWith("Retries exhausted")).toBe(false);
    const types = await auditEventTypes(repos, id);
    expect(types).toContain("dead_lettered");
    expect(types).not.toContain("retry_scheduled");
  });

  it("dead-letters an Error-like permanent pair that is not a ProviderError", async () => {
    const reason = "recipient rejected";
    const { outpost, repos } = setupScripted({
      failure: () => Object.assign(new Error(reason), { errorClass: "permanent", code: "provider_permanent" }),
    });
    const { id } = await outpost.send({ idempotencyKey: "perm-error-like", to: "e@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    const msg = await outpost.get(id);
    expect(msg.state).toBe("failed");
    expect(msg.attempts).toBe(0);
    expect(msg.lastError).toBe(reason);
    expect(msg.lastError?.startsWith("Retries exhausted")).toBe(false);
    const types = await auditEventTypes(repos, id);
    expect(types).toContain("dead_lettered");
    expect(types).not.toContain("retry_scheduled");
  });

  it("requeues a structural transient pair on the first tick", async () => {
    const { outpost, repos } = setupScripted({
      failure: () => ({ errorClass: "transient", code: "provider_transient" }),
    });
    const { id } = await outpost.send({ idempotencyKey: "trans-plain", to: "d@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    await expectFirstTickRequeue(outpost, repos, id);
  });

  it("requeues a plain Error on the first tick", async () => {
    const { outpost, repos } = setupScripted({ failure: () => new Error("boom") });
    const { id } = await outpost.send({ idempotencyKey: "plain-error", to: "d@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    const msg = await expectFirstTickRequeue(outpost, repos, id);
    expect(msg.lastError).toBe("boom");
  });

  it("requeues when only errorClass is permanent", async () => {
    const { outpost, repos } = setupScripted({ failure: () => ({ errorClass: "permanent" }) });
    const { id } = await outpost.send({ idempotencyKey: "only-class", to: "d@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    await expectFirstTickRequeue(outpost, repos, id);
  });

  it("requeues when only code is provider_permanent", async () => {
    const { outpost, repos } = setupScripted({ failure: () => ({ code: "provider_permanent" }) });
    const { id } = await outpost.send({ idempotencyKey: "only-code", to: "d@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    await expectFirstTickRequeue(outpost, repos, id);
  });

  it("requeues when open() throws before the provider sends", async () => {
    const encryptor: Encryptor = {
      alg: "test",
      async seal() {
        return { alg: "test", ciphertext: "sealed" };
      },
      async open() {
        throw new Error("decrypt");
      },
    };
    const { outpost, repos, provider } = setupScripted({
      encryption: { sealEncryptor: encryptor, openEncryptor: encryptor },
    });
    const { id } = await outpost.send({ idempotencyKey: "decrypt-fail", to: "d@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    const msg = await expectFirstTickRequeue(outpost, repos, id);
    expect(msg.lastError).toBe("decrypt");
    expect(provider.calls).toBe(0);
  });

  it("dead-letters a transient ProviderError after the default five attempts", async () => {
    const { outpost, clock } = setupScripted({
      failure: () => ProviderError.transient("upstream busy"),
    });
    const { id } = await outpost.send({ idempotencyKey: "exhaust", to: "d@example.com", subject: "S", text: "t" });
    // baseDelayMs 30000 with jitter 0.5: first delay is 15000, then doubles.
    const delays = [15_000, 30_000, 60_000, 120_000];
    for (let attempt = 1; attempt <= 4; attempt++) {
      await outpost.tickSend();
      const msg = await outpost.get(id);
      expect(msg.state).toBe("queued");
      expect(msg.attempts).toBe(attempt);
      const delay = delays[attempt - 1]!;
      expect(new Date(msg.nextAttemptAt).getTime() - clock.now().getTime()).toBe(delay);
      clock.advance(delay);
    }
    await outpost.tickSend();
    const failed = await outpost.get(id);
    expect(failed.state).toBe("failed");
    expect(failed.attempts).toBe(5);
    expect(failed.lastError?.startsWith("Retries exhausted (5)")).toBe(true);
  });

  it("reclaims a row abandoned in `sending` after the lease (crash recovery)", async () => {
    const { outpost, provider, clock, repos } = setup();
    const { id } = await outpost.send({ idempotencyKey: "stuck1", to: "s@example.com", subject: "S", text: "t" });
    // Simulate a worker that claimed the row then crashed mid-dispatch.
    await repos.outbox.updateState(id, { state: "sending" });
    expect((await outpost.get(id)).state).toBe("sending");

    // Within the lease: not reclaimed.
    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("sending");
    expect(provider.sent).toHaveLength(0);

    // Past the lease (default 5 min): reclaimed and sent.
    clock.advance(6 * 60 * 1000);
    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("sent");
    expect(provider.sent).toHaveLength(1);
  });

  it("replays a dead-lettered message", async () => {
    const { outpost, provider } = setup({ failNext: "permanent" });
    const { id } = await outpost.send({ idempotencyKey: "rp1", to: "f@example.com", subject: "S", text: "t" });
    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("failed");

    await outpost.replay(id);
    expect((await outpost.get(id)).state).toBe("queued");
    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("sent");
    expect(provider.sent).toHaveLength(1);
  });

  it("clears a provider message id when a transient retry returns to queued", async () => {
    const { outpost, provider, repos } = setup();
    const { id } = await outpost.send({
      idempotencyKey: "clear-pmid-retry",
      to: "retry-clear@example.com",
      subject: "S",
      text: "t",
    });
    await repos.outbox.updateState(id, { state: "queued", providerMessageId: "planted-id" });
    provider.failNext("transient");
    await outpost.tickSend();
    const msg = await outpost.get(id);
    expect(msg.state).toBe("queued");
    expect(msg.providerMessageId).toBeNull();
  });
});

describe("webhook lifecycle + suppression feedback", () => {
  async function sendAndDispatch(outpost: Outpost, to: string) {
    const { id } = await outpost.send({ idempotencyKey: `wh-${to}`, to, subject: "S", text: "t" });
    await outpost.tickSend();
    const msg = await outpost.get(id);
    return { id, providerMessageId: msg.providerMessageId! };
  }

  it("marks delivered on a delivered webhook", async () => {
    const { outpost } = setup();
    const { id, providerMessageId } = await sendAndDispatch(outpost, "g@example.com");
    const res = await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "delivered", providerMessageId }),
    });
    expect(res.accepted).toBe(true);
    expect((await outpost.get(id)).state).toBe("delivered");
  });

  it("suppresses on a hard bounce without storing the webhook recipient", async () => {
    const { outpost, repos } = setup();
    const { id, providerMessageId } = await sendAndDispatch(outpost, "h@example.com");
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({
        type: "bounced",
        providerMessageId,
        isHardBounce: true,
        recipient: "h@example.com",
      }),
    });
    expect((await outpost.get(id)).state).toBe("bounced");
    expect(await outpost.isSuppressed("h@example.com")).toBe(true);
    expect(repos.webhookEvents.events).toHaveLength(1);
    expect(repos.webhookEvents.events[0]).not.toHaveProperty("recipient");
  });

  it("suppresses on a complaint", async () => {
    const { outpost } = setup();
    const { providerMessageId } = await sendAndDispatch(outpost, "i@example.com");
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "complained", providerMessageId }),
    });
    expect(await outpost.isSuppressed("i@example.com")).toBe(true);
  });

  it("does not suppress on a soft bounce", async () => {
    const { outpost } = setup();
    const { providerMessageId } = await sendAndDispatch(outpost, "j@example.com");
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "bounced", providerMessageId, isHardBounce: false }),
    });
    expect(await outpost.isSuppressed("j@example.com")).toBe(false);
  });

  it("does not audit an unsuppress when the address was never listed", async () => {
    const { outpost, repos } = setup();
    expect(await outpost.unsuppress("absent@example.com")).toBe(false);
    expect(repos.audit.events.some((event) => event.eventType === "unsuppressed")).toBe(false);
    await outpost.suppress("listed@example.com", "manual", { note: "operator note", actor: "admin:test" });
    expect(await outpost.unsuppress("listed@example.com", { actor: "admin:test" })).toBe(true);
    expect(await outpost.unsuppress("listed@example.com")).toBe(false);
  });

  it("records dispatch_started and still sends when that audit fails", async () => {
    const { outpost, repos } = setup();
    const { id } = await outpost.send({
      idempotencyKey: "dispatch-started",
      to: "started@example.com",
      subject: "S",
      text: "t",
    });
    await outpost.tickSend();
    const types = await auditEventTypes(repos, id);
    expect(types.indexOf("dispatch_accepted")).toBeGreaterThan(types.indexOf("dispatch_started"));

    const failed = setup();
    const append = failed.repos.audit.append.bind(failed.repos.audit);
    failed.repos.audit.append = async (event) => {
      if (event.eventType === "dispatch_started") throw new Error("audit down");
      return append(event);
    };
    const sent = await failed.outpost.send({
      idempotencyKey: "dispatch-started-audit-down",
      to: "started-down@example.com",
      subject: "S",
      text: "t",
    });
    await failed.outpost.tickSend();
    expect((await failed.outpost.get(sent.id)).state).toBe("sent");
    expect(failed.provider.sent).toHaveLength(1);
    expect(await auditEventTypes(failed.repos, sent.id)).not.toContain("dispatch_started");
  });

  it("counts a new webhook suppression once", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const telemetry = new RecordingTelemetry();
    const outpost = createOutpost({
      repositories: inMemoryRepositories(clock),
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
      telemetry,
    });
    async function sent(key: string, to: string) {
      const { id } = await outpost.send({ idempotencyKey: key, to, subject: "S", text: "t" });
      await outpost.tickSend();
      return (await outpost.get(id)).providerMessageId!;
    }
    const first = await sent("bounce-1", "bounce@example.com");
    const second = await sent("bounce-2", "bounce@example.com");
    const soft = await sent("soft-1", "soft@example.com");
    const complaint = await sent("complaint-1", "complaint@example.com");
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "bounced", providerMessageId: first, isHardBounce: true }),
    });
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "bounced", providerMessageId: second, isHardBounce: true }),
    });
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "bounced", providerMessageId: soft, isHardBounce: false }),
    });
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "complained", providerMessageId: complaint }),
    });
    const added = telemetry.counters.filter((entry) => entry.name === "outpost.suppression.added");
    expect(added).toEqual([
      { name: "outpost.suppression.added", value: 1, attrs: { reason: "hard_bounce" } },
      { name: "outpost.suppression.added", value: 1, attrs: { reason: "complaint" } },
    ]);
  });

  async function auditCount(
    repos: ReturnType<typeof inMemoryRepositories>,
    id: string,
    eventType: string,
  ) {
    const types = await auditEventTypes(repos, id);
    return types.filter((type) => type === eventType).length;
  }

  it("clears the provider message id on replay so an old failure cannot dead-letter it", async () => {
    const { outpost, repos } = setup();
    const to = "replay-clear@example.com";
    const { id, providerMessageId } = await sendAndDispatch(outpost, to);
    expect((await outpost.get(id)).state).toBe("sent");

    const failedBody = JSON.stringify({
      type: "failed",
      providerMessageId,
      id: "evt-old-failure",
    });
    await outpost.webhook("fake", { headers: {}, rawBody: failedBody });
    expect((await outpost.get(id)).state).toBe("failed");

    await outpost.replay(id);
    const replayed = await outpost.get(id);
    expect(replayed.state).toBe("queued");
    expect(replayed.attempts).toBe(0);
    expect(replayed.lastError).toBeNull();
    expect(replayed.providerMessageId).toBeNull();

    const failedAudits = await auditCount(repos, id, "dispatch_failed");
    await outpost.webhook("fake", { headers: {}, rawBody: failedBody });
    expect((await outpost.get(id)).state).toBe("queued");
    expect(await auditCount(repos, id, "dispatch_failed")).toBe(failedAudits);

    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("sent");
  });

  it("does not suppress or append webhook_bounced when the bounce transition is rejected", async () => {
    const { outpost, repos } = setup();
    const to = "late-bounce@example.com";
    const { id, providerMessageId } = await sendAndDispatch(outpost, to);
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "delivered", providerMessageId, id: "evt-delivered" }),
    });
    expect((await outpost.get(id)).state).toBe("delivered");

    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({
        type: "bounced",
        providerMessageId,
        isHardBounce: true,
        id: "evt-bounce",
      }),
    });
    expect((await outpost.get(id)).state).toBe("delivered");
    expect(await outpost.isSuppressed(to)).toBe(false);
    expect(await auditEventTypes(repos, id)).not.toContain("webhook_bounced");
  });

  it("applies an early webhook once when the send stores that provider message id", async () => {
    const { outpost, repos } = setup();
    const { id } = await outpost.send({
      idempotencyKey: "wh-early@example.com",
      to: "early@example.com",
      subject: "S",
      text: "t",
    });
    const rawBody = JSON.stringify({
      type: "delivered",
      providerMessageId: "fake-1",
      id: "evt-early-delivered",
    });
    const early = await outpost.webhook("fake", { headers: {}, rawBody });
    expect(early.note).toMatch(/no matching message/);
    expect((await outpost.get(id)).state).toBe("queued");

    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("delivered");
    expect(await auditCount(repos, id, "webhook_delivered")).toBe(1);

    await outpost.webhook("fake", { headers: {}, rawBody });
    expect((await outpost.get(id)).state).toBe("delivered");
    expect(await auditCount(repos, id, "webhook_delivered")).toBe(1);
  });

  it("stores a new provider event id even when an older row has none", async () => {
    const { outpost, repos } = setup();
    await outpost.send({
      idempotencyKey: "wh-legacy-id",
      to: "legacy-id@example.com",
      subject: "S",
      text: "t",
    });
    const first = await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({
        type: "delivered",
        providerMessageId: "fake-1",
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
    });
    expect(first.note).toMatch(/no matching message/);
    const stored = repos.webhookEvents.events.length;

    const again = await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({
        type: "delivered",
        providerMessageId: "fake-1",
        occurredAt: "2026-01-01T00:05:00.000Z",
      }),
    });
    expect(again.note).toBe("duplicate provider event");
    expect(repos.webhookEvents.events.length).toBe(stored);

    const next = await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({
        type: "delivered",
        providerMessageId: "fake-1",
        id: "evt-after-legacy",
      }),
    });
    expect(next.note).toMatch(/no matching message/);
    expect(repos.webhookEvents.events.length).toBe(stored + 1);
  });

  it("keeps sent when applying a pending webhook throws", async () => {
    const { outpost, provider, repos } = setup();
    const { id } = await outpost.send({
      idempotencyKey: "wh-apply-throws",
      to: "apply-throws@example.com",
      subject: "S",
      text: "t",
    });
    repos.webhookEvents.listPendingByProviderMessageId = async () => {
      throw new Error("pending list down");
    };

    const tick = await outpost.tickSend();
    expect(tick.outcomes).toEqual([{ kind: "sent", providerMessageId: "fake-1" }]);
    expect(provider.sent).toHaveLength(1);
    expect((await outpost.get(id)).state).toBe("sent");
  });

  it("records one opened event and ignores the same open", async () => {
    const { outpost, repos } = setup();
    const { id, providerMessageId } = await sendAndDispatch(outpost, "open@example.com");
    const rawBody = JSON.stringify({
      type: "opened",
      providerMessageId,
      id: "evt-open",
    });
    await outpost.webhook("fake", { headers: {}, rawBody });
    expect((await outpost.get(id)).state).toBe("sent");
    expect(await auditCount(repos, id, "webhook_opened")).toBe(1);

    await outpost.webhook("fake", { headers: {}, rawBody });
    expect((await outpost.get(id)).state).toBe("sent");
    expect(await auditCount(repos, id, "webhook_opened")).toBe(1);
  });
});

describe("encryption at rest", () => {
  it("symmetric: round-trips body + recipient, stores ciphertext", async () => {
    const repos = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    const key = Buffer.alloc(32, 7).toString("base64");
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      encryption: { mode: "symmetric", key },
    });
    const { id } = await outpost.send({
      idempotencyKey: "enc1",
      to: "secret@example.com",
      subject: "S",
      text: "top secret",
    });
    const row = repos.outbox.messages.get(id)!;
    expect(row.id).toBe(id);
    expect(row.bodySealed.alg).toBe("aes-256-gcm");
    expect(row.bodySealed.bound).toBe(true);
    expect(JSON.stringify(row.bodySealed)).not.toContain("top secret");
    await outpost.tickSend();
    expect(provider.sent[0]!.message.body.text).toBe("top secret");
    expect(provider.sent[0]!.message.to).toBe("secret@example.com");
  });

  it("does not deliver a body envelope copied onto another row", async () => {
    const repos = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    const key = Buffer.alloc(32, 7).toString("base64");
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      encryption: { mode: "symmetric", key },
    });
    const first = await outpost.send({
      idempotencyKey: "enc-copy-a",
      to: "a@example.com",
      subject: "S",
      text: "first body",
    });
    const second = await outpost.send({
      idempotencyKey: "enc-copy-b",
      to: "b@example.com",
      subject: "S",
      text: "second body",
    });
    const rowA = repos.outbox.messages.get(first.id)!;
    const rowB = repos.outbox.messages.get(second.id)!;
    rowB.bodySealed = rowA.bodySealed;
    await outpost.tickSend();
    expect(provider.sent.map((sent) => sent.message.to)).toEqual(["a@example.com"]);
    expect(provider.sent[0]!.message.body.text).toBe("first body");
    expect((await outpost.get(second.id)).state).not.toBe("sent");
  });

  it("asymmetric: web tier seals, worker opens", async () => {
    // RSA keypair generated lazily for the test.
    const { generateKeyPairSync } = await import("node:crypto");
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const repos = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      encryption: { mode: "asymmetric", publicKey, privateKey },
    });
    const { id } = await outpost.send({
      idempotencyKey: "enc2",
      to: "z@example.com",
      subject: "S",
      text: "hybrid secret",
    });
    expect(repos.outbox.messages.get(id)!.bodySealed.alg).toBe("hybrid-rsa-aes-256-gcm");
    await outpost.tickSend();
    expect(provider.sent[0]!.message.body.text).toBe("hybrid secret");
  });

  it("asymmetric without a private key seals and refuses to open", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const repos = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      encryption: { mode: "asymmetric", publicKey, keyId: "web-only" },
    });
    const { id } = await outpost.send({
      idempotencyKey: "enc-web",
      to: "web@example.com",
      subject: "S",
      text: "sealed only",
    });
    expect(repos.outbox.messages.get(id)!.bodySealed.alg).toBe("hybrid-rsa-aes-256-gcm");
    await outpost.tickSend();
    expect(provider.sent).toHaveLength(0);
    expect((await outpost.get(id)).state).not.toBe("sent");
  });
});

describe("retention", () => {
  it("redacts PII of aged terminal rows but keeps the row", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      retention: { operationalTtlDays: 1, webhookWindowHours: 1, redactOnPurge: true, batchSize: 100, auditTtlDays: 365 },
    });
    const { id } = await outpost.send({ idempotencyKey: "ret1", to: "k@example.com", subject: "S", text: "pii body" });
    await outpost.tickSend();
    const { providerMessageId } = await outpost.get(id);
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "delivered", providerMessageId }),
    });

    clock.advance(3 * 24 * 60 * 60 * 1000); // 3 days later
    const report = await outpost.tickRetention();
    expect(report.operationalProcessed).toBe(1);
    const row = repos.outbox.messages.get(id)!;
    expect(row.bodySealed.alg).toBe("redacted");
    expect(row.recipientHmac).toBeTruthy(); // hash preserved for audit
    expect(repos.webhookEvents.events).toHaveLength(0);
  });

  it("deletes an aged terminal row when redaction is off", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      retention: { operationalTtlDays: 1, webhookWindowHours: 1, redactOnPurge: false, batchSize: 100, auditTtlDays: 365 },
    });
    const { id } = await outpost.send({ idempotencyKey: "ret-delete", to: "k@example.com", subject: "S", text: "pii body" });
    await outpost.tickSend();
    const { providerMessageId } = await outpost.get(id);
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "delivered", providerMessageId }),
    });

    clock.advance(3 * 24 * 60 * 60 * 1000);
    const report = await outpost.tickRetention();
    expect(report.operationalProcessed).toBe(1);
    expect(report.redacted).toBe(false);
    expect(repos.outbox.messages.get(id)).toBeUndefined();
    expect(repos.webhookEvents.events).toHaveLength(0);
  });

  it("keeps a webhook row at the cutoff and drops pending, applied, and rejected rows after it", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
      retention: { operationalTtlDays: 1, webhookWindowHours: 1, redactOnPurge: true, batchSize: 100, auditTtlDays: 365 },
    });
    const base = {
      provider: "fake",
      providerMessageId: "pm-age",
      raw: { address: "kept-until-delete@example.com" },
    };
    await repos.webhookEvents.record({ ...base, type: "delivered", providerEventId: "p" }, { disposition: "pending" });
    await repos.webhookEvents.record({ ...base, type: "bounced", providerEventId: "a" }, { disposition: "applied" });
    await repos.webhookEvents.record({ ...base, type: "complained", providerEventId: "r" }, { disposition: "rejected" });

    clock.advance(24 * 60 * 60 * 1000);
    await outpost.tickRetention();
    expect(repos.webhookEvents.events).toHaveLength(3);

    await repos.webhookEvents.record({
      ...base,
      type: "opened",
      providerEventId: "fresh",
      recipient: "fresh@example.com",
    });
    clock.advance(1);
    await outpost.tickRetention();
    expect(repos.webhookEvents.events).toHaveLength(1);
    expect(repos.webhookEvents.events[0]).not.toHaveProperty("recipient");
    expect(repos.webhookEvents.events[0]?.raw).toEqual({ address: "kept-until-delete@example.com" });
  });

  it("still redacts the outbox when the webhook repository has no deleteOlderThan", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    const webhookEvents = new Proxy(repos.webhookEvents, {
      get(target, prop, receiver) {
        if (prop === "deleteOlderThan") return undefined;
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const outpost = createOutpost({
      repositories: { ...repos, webhookEvents },
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      retention: { operationalTtlDays: 1, webhookWindowHours: 1, redactOnPurge: true, batchSize: 100, auditTtlDays: 365 },
    });
    const { id } = await outpost.send({ idempotencyKey: "ret-no-webhook-delete", to: "k@example.com", subject: "S", text: "pii body" });
    await outpost.tickSend();
    const { providerMessageId } = await outpost.get(id);
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({ type: "delivered", providerMessageId, recipient: "k@example.com" }),
    });
    clock.advance(3 * 24 * 60 * 60 * 1000);

    const report = await outpost.tickRetention();
    expect(report.operationalProcessed).toBe(1);
    expect(repos.outbox.messages.get(id)?.bodySealed.alg).toBe("redacted");
    expect(repos.webhookEvents.events).toHaveLength(1);
  });

  it("leaves a row replayed during claim unredacted", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    provider.failNext("permanent");
    let outpost!: Outpost;
    const outbox = new Proxy(repos.outbox, {
      get(target, prop, receiver) {
        if (prop === "claimTerminalForPurge") {
          return async (olderThan: Date, limit: number) => {
            const batch = await target.claimTerminalForPurge(olderThan, limit);
            for (const message of batch) await outpost.replay(message.id);
            return batch;
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    outpost = createOutpost({
      repositories: { ...repos, outbox },
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      retention: { operationalTtlDays: 1, webhookWindowHours: 1, redactOnPurge: true, batchSize: 100, auditTtlDays: 365 },
    });
    const { id } = await outpost.send({ idempotencyKey: "ret-replay", to: "k@example.com", subject: "S", text: "pii body" });
    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("failed");
    const stored = repos.outbox.messages.get(id)!;
    const body = { ...stored.bodySealed };
    const recipient = { ...stored.recipientSealed };

    clock.advance(3 * 24 * 60 * 60 * 1000);
    const report = await outpost.tickRetention();
    expect(report.operationalProcessed).toBe(0);
    const after = repos.outbox.messages.get(id)!;
    expect(after.state).toBe("queued");
    expect(after.bodySealed).toEqual(body);
    expect(after.recipientSealed).toEqual(recipient);
  });

  it("throws before an id-only purge write when the eligible methods are missing", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    provider.failNext("permanent");
    const calls = { redact: 0, delete: 0 };
    const outbox = new Proxy(repos.outbox, {
      get(target, prop, receiver) {
        if (prop === "redactBatchIfEligible" || prop === "deleteBatchIfEligible") return undefined;
        if (prop === "redactBatch") {
          return async (ids: readonly string[]) => {
            calls.redact += 1;
            return target.redactBatch(ids);
          };
        }
        if (prop === "deleteBatch") {
          return async (ids: readonly string[]) => {
            calls.delete += 1;
            return target.deleteBatch(ids);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const outpost = createOutpost({
      repositories: { ...repos, outbox },
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      retention: { operationalTtlDays: 1, webhookWindowHours: 1, redactOnPurge: true, batchSize: 100, auditTtlDays: 365 },
    });
    const { id } = await outpost.send({ idempotencyKey: "ret-missing", to: "k@example.com", subject: "S", text: "pii body" });
    await outpost.tickSend();
    const before = repos.outbox.messages.get(id)!;
    const body = { ...before.bodySealed };
    const recipient = { ...before.recipientSealed };
    clock.advance(3 * 24 * 60 * 60 * 1000);

    await expect(outpost.tickRetention()).rejects.toThrow(
      /redactBatchIfEligible and deleteBatchIfEligible/,
    );
    expect(calls.redact).toBe(0);
    expect(calls.delete).toBe(0);
    const after = repos.outbox.messages.get(id)!;
    expect(after.state).toBe("failed");
    expect(after.bodySealed).toEqual(body);
    expect(after.recipientSealed).toEqual(recipient);
  });

  async function ageTwoFailed(pause: number): Promise<{ claimedAt: number[]; elapsed: number; processed: number }> {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    provider.failNext("permanent");
    provider.failNext("permanent");
    const claimedAt: number[] = [];
    const claim = repos.outbox.claimTerminalForPurge.bind(repos.outbox);
    repos.outbox.claimTerminalForPurge = async (olderThan, limit) => {
      claimedAt.push(Date.now());
      return claim(olderThan, limit);
    };
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      retention: {
        operationalTtlDays: 1,
        webhookWindowHours: 1,
        redactOnPurge: true,
        batchSize: 1,
        batchPauseMs: pause,
        auditTtlDays: 365,
      },
    });
    await outpost.send({ idempotencyKey: "pause-a", to: "a@example.com", subject: "S", text: "body" });
    await outpost.send({ idempotencyKey: "pause-b", to: "b@example.com", subject: "S", text: "body" });
    await outpost.tickSend();
    await outpost.tickSend();
    clock.advance(3 * 24 * 60 * 60 * 1000);
    const started = Date.now();
    const report = await outpost.tickRetention();
    return { claimedAt, elapsed: Date.now() - started, processed: report.operationalProcessed };
  }

  it("waits after each full retention batch before the next claim", async () => {
    const pause = 25;
    const { claimedAt, processed } = await ageTwoFailed(pause);
    expect(processed).toBe(2);
    expect(claimedAt.length).toBe(3);
    // setTimeout can resolve a few milliseconds before the nominal delay.
    const earliest = pause - 5;
    expect(claimedAt[1]! - claimedAt[0]!).toBeGreaterThanOrEqual(earliest);
    expect(claimedAt[2]! - claimedAt[1]!).toBeGreaterThanOrEqual(earliest);
  });

  it("does not wait after a short batch or when the pause is not a positive duration", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    provider.failNext("permanent");
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      retention: {
        operationalTtlDays: 1,
        webhookWindowHours: 1,
        redactOnPurge: true,
        batchSize: 100,
        batchPauseMs: 5_000,
        auditTtlDays: 365,
      },
    });
    await outpost.send({ idempotencyKey: "pause-short", to: "c@example.com", subject: "S", text: "body" });
    await outpost.tickSend();
    clock.advance(3 * 24 * 60 * 60 * 1000);
    const started = Date.now();
    const report = await outpost.tickRetention();
    expect(report.operationalProcessed).toBe(1);
    expect(Date.now() - started).toBeLessThan(1_000);

    const skipped = await ageTwoFailed(Number.NaN);
    expect(skipped.processed).toBe(2);
    expect(skipped.elapsed).toBeLessThan(1_000);
  });
});

describe("retention eligibility predicate", () => {
  const tombstone = { alg: "redacted", ciphertext: "" };
  const future = new Date("2027-01-01T00:00:00.000Z");

  function steppingClock(): () => Date {
    let tick = 0;
    const origin = new Date("2026-01-01T00:00:00.000Z").getTime();
    return () => new Date(origin + tick++ * 1000);
  }

  function draft(overrides: Partial<NewMessage> = {}): NewMessage {
    return {
      idempotencyKey: `k-${Math.random().toString(36).slice(2)}`,
      recipientHmac: "hmac-1",
      recipientSealed: { alg: "plain", ciphertext: "person@example.com" },
      bodySealed: { alg: "plain", ciphertext: "body" },
      subject: "Subject",
      templateId: null,
      templateVersion: null,
      provider: "fake",
      metadata: { orderId: "1" },
      state: "failed",
      scheduledFor: null,
      nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
      ...overrides,
    };
  }

  it("skips a failed row moved to queued before the eligible write", async () => {
    const repo = new InMemoryOutboxRepository(steppingClock());
    const redactMe = await repo.insert(draft());
    const deleteMe = await repo.insert(draft());
    const redactBody = { ...redactMe.bodySealed };
    const redactRecipient = { ...redactMe.recipientSealed };
    const deleteBody = { ...deleteMe.bodySealed };
    const deleteRecipient = { ...deleteMe.recipientSealed };
    await repo.updateState(redactMe.id, { state: "queued" });
    await repo.updateState(deleteMe.id, { state: "queued" });

    expect(await repo.redactBatchIfEligible([redactMe.id], future)).toBe(0);
    expect(await repo.deleteBatchIfEligible([deleteMe.id], future)).toBe(0);

    const redacted = repo.messages.get(redactMe.id)!;
    const deleted = repo.messages.get(deleteMe.id)!;
    expect(redacted.state).toBe("queued");
    expect(deleted.state).toBe("queued");
    expect(redacted.bodySealed).toEqual(redactBody);
    expect(redacted.recipientSealed).toEqual(redactRecipient);
    expect(deleted.bodySealed).toEqual(deleteBody);
    expect(deleted.recipientSealed).toEqual(deleteRecipient);
  });

  it("redacts or deletes a terminal row older than the cutoff", async () => {
    const repo = new InMemoryOutboxRepository(steppingClock());
    const redactMe = await repo.insert(draft({ subject: "Keep", metadata: { orderId: "9" } }));
    const deleteMe = await repo.insert(draft());
    await repo.updateState(redactMe.id, { state: "failed", lastError: "boom" });

    expect(await repo.redactBatchIfEligible([redactMe.id], future)).toBe(1);
    const stored = repo.messages.get(redactMe.id)!;
    expect(stored.state).toBe("failed");
    expect(stored.bodySealed).toEqual(tombstone);
    expect(stored.recipientSealed).toEqual(tombstone);
    expect(stored.recipientHmac).toBe("hmac-1");
    expect(stored.subject).toBe("Keep");
    expect(stored.metadata).toEqual({ orderId: "9" });
    expect(stored.lastError).toBe("boom");

    expect(await repo.deleteBatchIfEligible([deleteMe.id], future)).toBe(1);
    expect(repo.messages.get(deleteMe.id)).toBeUndefined();
  });

  it("skips a terminal row whose updatedAt is not before the cutoff", async () => {
    const repo = new InMemoryOutboxRepository(steppingClock());
    const message = await repo.insert(draft({ state: "delivered" }));
    const body = { ...message.bodySealed };

    expect(await repo.redactBatchIfEligible([message.id], message.updatedAt)).toBe(0);
    expect(await repo.deleteBatchIfEligible([message.id], message.updatedAt)).toBe(0);
    expect(repo.messages.get(message.id)!.bodySealed).toEqual(body);
  });

  it("skips sent rows even when updatedAt is old", async () => {
    const repo = new InMemoryOutboxRepository(steppingClock());
    const message = await repo.insert(draft({ state: "sent" }));
    const body = { ...message.bodySealed };

    expect(await repo.redactBatchIfEligible([message.id], future)).toBe(0);
    expect(await repo.deleteBatchIfEligible([message.id], future)).toBe(0);
    const stored = repo.messages.get(message.id)!;
    expect(stored.state).toBe("sent");
    expect(stored.bodySealed).toEqual(body);
  });

  it("does not rewrite a row that is already redacted", async () => {
    const repo = new InMemoryOutboxRepository(steppingClock());
    const message = await repo.insert(
      draft({ state: "complained", bodySealed: tombstone, recipientSealed: tombstone }),
    );
    const updatedAt = repo.messages.get(message.id)!.updatedAt.getTime();

    expect(await repo.redactBatchIfEligible([message.id], future)).toBe(0);
    const stored = repo.messages.get(message.id)!;
    expect(stored.updatedAt.getTime()).toBe(updatedAt);
    expect(stored.bodySealed).toEqual(tombstone);
    expect(stored.recipientSealed).toEqual(tombstone);
  });

  it("returns 0 for an empty id list", async () => {
    const repo = new InMemoryOutboxRepository(steppingClock());
    expect(await repo.redactBatchIfEligible([], future)).toBe(0);
    expect(await repo.deleteBatchIfEligible([], future)).toBe(0);
  });

  it("id-only batch methods still write without the eligibility predicate", async () => {
    const repo = new InMemoryOutboxRepository(steppingClock());
    const queued = await repo.insert(draft({ state: "queued" }));
    expect(await repo.redactBatch([queued.id])).toBe(1);
    expect(repo.messages.get(queued.id)!.bodySealed).toEqual(tombstone);
    const sent = await repo.insert(draft({ state: "sent" }));
    expect(await repo.deleteBatch([sent.id])).toBe(1);
    expect(repo.messages.get(sent.id)).toBeUndefined();
  });
});

describe("api keys + auth", () => {
  it("creates a key, authorizes the right scope, rejects others", async () => {
    const { outpost } = setup();
    const created = await outpost.keys.create({ label: "send-only", scopes: ["messages:send"] });
    expect(created.secret).toMatch(/^opk_/);

    const ctx = await outpost.auth.authorize(created.secret, "messages:send");
    expect(ctx.keyId).toBe(created.id);

    await expect(outpost.auth.authorize(created.secret, "suppressions:write")).rejects.toThrow();
  });

  it("rejects a revoked key immediately", async () => {
    const { outpost } = setup();
    const created = await outpost.keys.create({ label: "k", scopes: ["admin"] });
    await outpost.keys.revoke(created.id);
    await expect(outpost.auth.resolve(created.secret)).rejects.toThrow();
  });
});

describe("message list limit", () => {
  it("caps a huge limit and keeps the default and the documented maximum", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const repos = inMemoryRepositories(clock);
    const seen: Array<number | undefined> = [];
    const inner = repos.outbox.list.bind(repos.outbox);
    repos.outbox.list = async (query) => {
      seen.push(query.limit);
      return inner(query);
    };
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
    });

    await outpost.list({ limit: 10_000 });
    await outpost.list({});
    await outpost.list({ limit: 20 });
    await outpost.list({ limit: 100 });
    await outpost.list({ limit: Number.NaN });
    await outpost.list({ limit: 0 });

    expect(seen).toEqual([100, 50, 20, 100, 50, 50]);
  });
});
