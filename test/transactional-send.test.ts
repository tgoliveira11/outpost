import { describe, expect, it } from "vitest";
import { createOutpost, type EnqueueInput, type EnqueuePersistenceScope } from "../src/index.js";
import { FakeEmailProvider, inMemoryRepositories } from "../src/testing/index.js";

const HMAC_KEY = "test-key-at-least-16-bytes-long-aaaa";

const input: EnqueueInput = {
  idempotencyKey: "order-1-receipt",
  to: "buyer@example.com",
  subject: "Receipt",
  text: "thanks",
};

describe("sendWithin", () => {
  it("enqueues and audits only the scope, dedupes, and leaves the provider idle", async () => {
    const root = inMemoryRepositories();
    const scope = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: root,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
    });

    const first = await outpost.sendWithin(input, scope);
    const again = await outpost.sendWithin(input, scope);

    expect(first.deduplicated).toBe(false);
    expect(first.state).toBe("queued");
    expect(again).toMatchObject({ id: first.id, deduplicated: true });
    expect(scope.outbox.messages.size).toBe(1);
    expect((await scope.audit.listForMessage(first.id)).map((event) => event.eventType)).toEqual(["enqueued"]);
    expect(root.outbox.messages.size).toBe(0);
    expect(provider.sent).toEqual([]);

    const onRoot = await outpost.send({ ...input, idempotencyKey: "order-1-root" });
    expect(root.outbox.messages.has(onRoot.id)).toBe(true);
    expect(scope.outbox.messages.has(onRoot.id)).toBe(false);
    expect(provider.sent).toEqual([]);
  });

  it("rejects a scope persist failure and does not write the root outbox", async () => {
    const root = inMemoryRepositories();
    const scope = inMemoryRepositories();
    scope.outbox.insert = async () => {
      throw new Error("scope persist failed");
    };
    const outpost = createOutpost({
      repositories: root,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
    });

    await expect(outpost.sendWithin(input, scope)).rejects.toThrow(/scope persist failed/);
    expect(root.outbox.messages.size).toBe(0);
    expect(scope.outbox.messages.size).toBe(0);
  });

  it("rejects a JavaScript scope that omits audit and writes neither outbox", async () => {
    const root = inMemoryRepositories();
    const scope = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: root,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
    });
    const withoutAudit = {
      outbox: scope.outbox,
      suppressions: scope.suppressions,
    } as EnqueuePersistenceScope;

    const pending = Promise.resolve().then(() => outpost.sendWithin(input, withoutAudit));
    await expect(pending).rejects.toThrow(/explicit scope/);
    expect(root.outbox.messages.size).toBe(0);
    expect(scope.outbox.messages.size).toBe(0);
  });
});
