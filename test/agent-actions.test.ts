import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createOutpost, createAgentActionFacade, type EnqueueInput } from "../src/index.js";
import { ValidationError } from "../src/domain/errors.js";
import {
  FakeClock,
  FakeEmailProvider,
  InMemoryAgentActionRepository,
  inMemoryRepositories,
} from "../src/testing/index.js";
import { AesGcmEncryptor, NoopEncryptor } from "../src/adapters/crypto/encryptors.js";
import { evaluateManagedEmailDispatch, type AgentResolution } from "../src/application/agent-actions.js";
import type { AgentActionRepository } from "../src/ports/agent-actions.js";
import {
  MANAGED_EMAIL_METADATA_KEY,
  agentEmailIdempotencyKey,
  type AgentAuthorization,
} from "../src/domain/agent-action.js";

const HMAC_KEY = "test-key-at-least-16-bytes-long-aaaa";
const inboxEncryptor = new AesGcmEncryptor(Buffer.alloc(32, 9), "inbox-test");

function sealedFacade(
  store: AgentActionRepository,
  bindings: Parameters<typeof createAgentActionFacade>[1],
) {
  return createAgentActionFacade(store, {
    inboxSeal: inboxEncryptor,
    inboxOpen: inboxEncryptor,
    clock: new FakeClock(),
    retention: { inboxTtlDays: 30 },
    ...bindings,
  });
}

function allowInbox(body = "hello from the host"): AgentResolution {
  return {
    decision: "allow",
    occurrenceId: "occ-1",
    channel: "inbox",
    recipientRef: "user-1",
    body,
  };
}

describe("agent actions", () => {
  it("shares one canonical id across authorized actors and does not duplicate the inbox", async () => {
    const store = new InMemoryAgentActionRepository();
    const resolve = async (): Promise<AgentResolution> => allowInbox();
    const first = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve,
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });
    const second = sealedFacade(store, {
      principalId: "actor-b",
      tenantId: "tenant-1",
      resolve,
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });

    const [left, right] = await Promise.all([
      first.requestAction({ action: "notify", reference: "order-1" }),
      second.requestAction({ action: "notify", reference: "order-1" }),
    ]);

    expect(left.id).toBeTruthy();
    expect(right).toEqual(left);
    expect(left).toMatchObject({ state: "committed", channel: "inbox" });
    expect(store.inbox.size).toBe(1);
    expect(store.rows.size).toBe(1);
    const saved = [...store.rows.values()][0]!;
    expect(JSON.stringify(saved)).not.toContain("hello from the host");
    expect(left).not.toHaveProperty("body");
  });

  it("rolls the action and inbox back with the host unit of work", async () => {
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox(),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
    });

    await expect(
      store.transaction(async () => {
        await facade.requestAction({ action: "notify", reference: "order-1" });
        throw new Error("business failed");
      }),
    ).rejects.toThrow("business failed");

    expect(store.rows.size).toBe(0);
    expect(store.inbox.size).toBe(0);

    const email = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "occ-email",
        channel: "email",
        email: {
          idempotencyKey: "ignored",
          to: "buyer@example.com",
          subject: "Receipt",
          text: "secret body",
        },
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    const box = new Map(repos.outbox.messages);
    const saved = store.snapshot();
    await expect(
      (async () => {
        await email.requestAction({ action: "receipt", reference: "order-9" });
        throw new Error("business failed");
      })(),
    ).rejects.toThrow("business failed");
    store.restore(saved);
    repos.outbox.messages.clear();
    for (const [id, message] of box) repos.outbox.messages.set(id, message);
    expect(store.rows.size).toBe(0);
    expect(repos.outbox.messages.size).toBe(0);
  });

  it("refuses a rejected actor before disclosing or deduping the canonical row", async () => {
    const store = new InMemoryAgentActionRepository();
    let canonicalReads = 0;
    const guarded = new Proxy(store, {
      get(target, prop, receiver) {
        if (prop === "insertCanonical") {
          return async (...args: Parameters<typeof store.insertCanonical>) => {
            canonicalReads += 1;
            return target.insertCanonical(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const allowed = sealedFacade(guarded, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox(),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });
    const created = await allowed.requestAction({ action: "notify", reference: "order-1" });
    const before = canonicalReads;

    const rejected = sealedFacade(guarded, {
      principalId: "intruder",
      tenantId: "tenant-1",
      resolve: async () => ({ decision: "refuse" }),
      authorize: async () => "refuse",
      authorizeInbox: async () => "refuse",
    });
    const denial = await rejected.requestAction({ action: "notify", reference: "order-1" });
    expect(denial.state).toBe("refused");
    expect(denial.id).not.toBe(created.id);
    expect(canonicalReads).toBe(before);
    expect(store.inbox.size).toBe(1);

    const peeked = await rejected.getActionStatus({ id: created.id! });
    expect(peeked).toEqual({ state: "refused" });
    expect(peeked).not.toHaveProperty("channel");
  });

  it("does not call the provider when dispatch policy changes, and fails closed without a gate", async () => {
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    provider.idempotentAcceptance = true;
    let open = true;
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      agentActions: {
        repository: store,
        reauthorize: async () => (open ? "allow" : "refuse"),
      },
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "occ-2",
        channel: "email",
        email: emailInput(),
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    const queued = await facade.requestAction({ action: "receipt", reference: "order-2" });
    open = false;
    await outpost.tickSend();
    expect(provider.sent).toEqual([]);
    expect(await facade.getActionStatus({ id: queued.id! })).toMatchObject({ state: "refused" });

    const unmanaged = new FakeEmailProvider();
    const plain = createOutpost({
      repositories: inMemoryRepositories(),
      providers: [unmanaged],
      recipientHmacKey: HMAC_KEY,
      agentActions: {
        repository: store,
        reauthorize: async () => "refuse",
      },
    });
    await plain.send(emailInput("plain-1"));
    await plain.tickSend();
    expect(unmanaged.sent).toHaveLength(1);

    const closedProvider = new FakeEmailProvider();
    const closedRepos = inMemoryRepositories();
    const closed = createOutpost({
      repositories: closedRepos,
      providers: [closedProvider],
      recipientHmacKey: HMAC_KEY,
    });
    await expect(
      closed.send({
        ...emailInput("managed-unconfigured"),
        metadata: { outpostManagedEmail: { actionId: "missing-gate" } },
      }),
    ).rejects.toThrow(/reserved metadata is not accepted/);
    expect(closedProvider.sent).toEqual([]);
    expect(closedRepos.outbox.messages.size).toBe(0);
  });

  it("accepts idempotent managed email once and fences an uncertain provider", async () => {
    const idempotentProvider = new FakeEmailProvider();
    idempotentProvider.idempotentAcceptance = true;
    const idempotent = await dispatchManaged(idempotentProvider, "idem-occ");
    expect(idempotent.provider.sent).toHaveLength(1);
    expect(await idempotent.facade.getActionStatus({ id: idempotent.status.id! })).toMatchObject({
      state: "accepted",
      channel: "email",
    });
    await idempotent.outpost.tickSend();
    expect(idempotent.provider.sent).toHaveLength(1);
    const stored = [...idempotent.store.rows.values()][0]!;
    expect(JSON.stringify(stored)).not.toContain("buyer@example.com");
    expect(JSON.stringify(stored)).not.toContain("secret body");

    const uncertainProvider = new FakeEmailProvider();
    let calls = 0;
    uncertainProvider.send = async () => {
      calls += 1;
      throw new Error("socket reset");
    };
    const uncertain = await dispatchManaged(uncertainProvider, "amb-occ", { tick: false });
    await uncertain.outpost.tickSend();
    expect(calls).toBe(1);
    expect([...uncertain.store.rows.values()][0]?.state).toBe("ambiguous");
    await uncertain.outpost.tickSend();
    expect(calls).toBe(1);
    expect(uncertain.provider.sent).toEqual([]);
  });

  it("replays a supported idempotent accept only inside the persisted window and the same message", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const provider = new FakeEmailProvider();
    provider.idempotentAcceptance = true;
    provider.idempotencyWindowMs = 60_000;
    provider.failNext("transient");
    provider.failNext("transient");
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      random: () => 0,
      agentActions: {
        repository: store,
        reauthorize: async () => "allow",
      },
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "window-occ",
        channel: "email",
        email: emailInput(),
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    const status = await facade.requestAction({ action: "receipt", reference: "window-occ" });
    await outpost.tickSend();
    await outpost.tickSend();
    expect(provider.sent).toHaveLength(0);
    const calls = () => [...store.rows.values()][0];
    expect(calls()?.firstAttemptAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(calls()?.messageId).toBe([...repos.outbox.messages.keys()][0]);

    clock.advance(60_000);
    await outpost.tickSend();
    expect(await facade.getActionStatus({ id: status.id! })).toMatchObject({ state: "ambiguous" });
    expect(provider.sent).toHaveLength(0);
    const message = [...repos.outbox.messages.values()][0]!;
    expect(message.state).toBe("failed");
    expect(message.attempts).toBe(2);
  });

  it("reads inbox messages only for the authorized tenant and recipient", async () => {
    const store = new InMemoryAgentActionRepository();
    let inboxQueries = 0;
    const guarded = new Proxy(store, {
      get(target, prop, receiver) {
        if (prop === "listInbox") {
          return async (...args: Parameters<typeof store.listInbox>) => {
            inboxQueries += 1;
            return target.listInbox(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const owner = sealedFacade(guarded, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible"),
      authorize: async () => "allow",
      authorizeInbox: async (input) =>
        input.tenantId === "tenant-1" && input.recipientRef === "user-1" ? "allow" : "refuse",
    });
    await owner.requestAction({ action: "notify", reference: "order-1" });
    const other = sealedFacade(store, {
      principalId: "actor-b",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("other"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });
    await other.requestAction({ action: "notify", reference: "order-1" });

    const page = await owner.readInbox({ recipientRef: "user-1" });
    expect(page).toMatchObject({ state: "allow" });
    if (page.state === "allow") {
      expect(page.messages.map((message) => message.body)).toEqual(["visible"]);
    }

    const stranger = sealedFacade(guarded, {
      principalId: "actor-c",
      tenantId: "tenant-2",
      resolve: async () => ({ decision: "refuse" }),
      authorize: async () => "refuse",
      authorizeInbox: async () => "refuse",
    });
    const before = inboxQueries;
    expect(await stranger.readInbox({ recipientRef: "user-1" })).toEqual({ state: "refused" });
    expect(inboxQueries).toBe(before);
    expect(await owner.readInbox({ recipientRef: "user-2" })).toEqual({ state: "refused" });
  });

  it("records catalog unavailability and refuses a decision it does not recognize", async () => {
    const store = new InMemoryAgentActionRepository();
    const unavailable = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({ decision: "unavailable" }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
    });
    const paused = await unavailable.requestAction({ action: "notify", reference: "order-1" });
    expect(paused).toEqual({ id: paused.id, state: "unavailable" });
    expect(paused).not.toHaveProperty("channel");
    expect(await unavailable.getActionStatus({ id: paused.id! })).toEqual({
      id: paused.id,
      state: "unavailable",
    });

    const otherActor = sealedFacade(store, {
      principalId: "actor-b",
      tenantId: "tenant-1",
      resolve: async () => ({ decision: "refuse" }),
      authorize: async () => "refuse",
      authorizeInbox: async () => "refuse",
    });
    expect(await otherActor.getActionStatus({ id: paused.id! })).toEqual({ state: "refused" });

    const otherTenant = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-2",
      resolve: async () => ({ decision: "refuse" }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
    });
    expect(await otherTenant.getActionStatus({ id: paused.id! })).toEqual({ state: "refused" });
    expect(await unavailable.getActionStatus({ id: randomUUID() })).toEqual({ state: "refused" });

    const unknown = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({ decision: "later" }) as AgentResolution,
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
    });
    const rejected = await unknown.requestAction({ action: "notify", reference: "order-2" });
    expect(rejected.state).toBe("refused");
    expect(rejected.id).not.toBe(paused.id);
    expect(store.inbox.size).toBe(0);
    expect([...store.rows.values()].every((row) => row.canonicalKey === null)).toBe(true);
  });

  it("rejects an incomplete action before writing a delivery", async () => {
    const store = new InMemoryAgentActionRepository();
    let resolved = 0;
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => {
        resolved += 1;
        return allowInbox();
      },
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      enqueueEmail: async () => {
        throw new Error("enqueue should not run");
      },
    });

    await expect(facade.requestAction({ action: " ", reference: "order-1" })).rejects.toThrow(
      /action is required/,
    );
    await expect(
      facade.requestAction({ action: 12 as unknown as string, reference: "order-1" }),
    ).rejects.toThrow(ValidationError);
    await expect(
      facade.requestAction({ action: "notify", reference: "r".repeat(201) }),
    ).rejects.toThrow(/reference is required/);
    expect(resolved).toBe(0);

    const blankPrincipal = sealedFacade(store, {
      principalId: " ",
      tenantId: "tenant-1",
      resolve: async () => allowInbox(),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });
    await expect(
      blankPrincipal.requestAction({ action: "notify", reference: "order-1" }),
    ).rejects.toThrow(/principalId is required/);

    const cases: Array<{ resolve: () => Promise<AgentResolution>; message: RegExp }> = [
      { resolve: async () => allowInbox(""), message: /inbox body is required/ },
      { resolve: async () => allowInbox("x".repeat(100_001)), message: /inbox body is too long/ },
      {
        resolve: async () =>
          ({ decision: "allow", occurrenceId: "occ-x", channel: "sms" }) as AgentResolution,
        message: /unsupported agent action channel/,
      },
      {
        resolve: async () => ({
          decision: "allow",
          occurrenceId: "occ-mail",
          channel: "email",
          email: emailInput(),
        }),
        message: /enqueueEmail is required/,
      },
    ];
    for (const item of cases) {
      const attempt = sealedFacade(store, {
        principalId: "actor-a",
        tenantId: "tenant-1",
        resolve: item.resolve,
        authorize: async () => "allow",
        authorizeInbox: async () => "allow",
      });
      await expect(attempt.requestAction({ action: "notify", reference: "order-1" })).rejects.toThrow(
        item.message,
      );
    }
    const missingEmail = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () =>
        ({ decision: "allow", occurrenceId: "occ-mail", channel: "email" }) as AgentResolution,
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      enqueueEmail: async () => {
        throw new Error("enqueue should not run");
      },
    });
    await expect(
      missingEmail.requestAction({ action: "notify", reference: "order-1" }),
    ).rejects.toThrow(/managed email parameters are required/);
    expect(store.rows.size).toBe(0);
    expect(store.inbox.size).toBe(0);
  });

  it("rejects managed email fields that are not strings", async () => {
    const store = new InMemoryAgentActionRepository();
    const invalid: Array<Record<string, unknown>> = [
      { to: "  " },
      { to: 1 },
      { subject: 1 },
      { html: 1 },
      { text: 1 },
      { provider: 1 },
      { idempotencyKey: 1 },
    ];
    for (const [index, patch] of invalid.entries()) {
      const facade = sealedFacade(store, {
        principalId: "actor-a",
        tenantId: "tenant-1",
        resolve: async () => ({
          decision: "allow",
          occurrenceId: `occ-bad-mail-${index}`,
          channel: "email",
          email: { ...emailInput(), ...patch } as EnqueueInput,
        }),
        authorize: async () => "allow",
        authorizeInbox: async () => "allow",
        enqueueEmail: async () => {
          throw new Error("enqueue should not run");
        },
      });
      await expect(facade.requestAction({ action: "notify", reference: "order-1" })).rejects.toThrow(
        /managed email/,
      );
    }
  });

  it("treats a missing action repository as an unbound managed send", async () => {
    await expect(
      evaluateManagedEmailDispatch({
        repository: undefined,
        reauthorize: undefined,
        idempotentAcceptance: false,
        now: new Date("2026-01-01T00:00:00.000Z"),
        outboxMessageId: "11111111-1111-4111-8111-111111111111",
        actionId: "22222222-2222-4222-8222-222222222222",
      }),
    ).resolves.toEqual({ effect: "unbound" });
  });

  it("withholds status and inbox rows when authorization is temporarily unavailable", async () => {
    const store = new InMemoryAgentActionRepository();
    let inboxQueries = 0;
    const guarded = new Proxy(store, {
      get(target, prop, receiver) {
        if (prop === "listInbox") {
          return async (...args: Parameters<typeof store.listInbox>) => {
            inboxQueries += 1;
            return target.listInbox(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const owner = sealedFacade(guarded, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });
    const created = await owner.requestAction({ action: "notify", reference: "order-1" });
    const before = inboxQueries;

    const blocked = sealedFacade(guarded, {
      principalId: "actor-b",
      tenantId: "tenant-1",
      resolve: async () => ({ decision: "refuse" }),
      authorize: async () => "unavailable" satisfies AgentAuthorization,
      authorizeInbox: async () => "unavailable",
    });
    expect(await blocked.getActionStatus({ id: created.id! })).toEqual({ state: "unavailable" });
    expect(await blocked.readInbox({ recipientRef: "user-1" })).toEqual({ state: "unavailable" });
    expect(inboxQueries).toBe(before);
    expect(await owner.readInbox({ recipientRef: "user-1" })).toMatchObject({
      state: "allow",
      messages: [expect.objectContaining({ body: "visible" })],
    });
  });

  it("restores a committed inbox when a later unit of work fails", async () => {
    const store = new InMemoryAgentActionRepository();
    const owner = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("kept"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });
    const kept = await owner.requestAction({ action: "notify", reference: "order-1" });

    await expect(
      store.transaction(async () => {
        const second = sealedFacade(store, {
          principalId: "actor-a",
          tenantId: "tenant-1",
          resolve: async () => ({
            decision: "allow",
            occurrenceId: "occ-2",
            channel: "inbox",
            recipientRef: "user-1",
            body: "rolled-back",
          }),
          authorize: async () => "allow",
          authorizeInbox: async () => "allow",
        });
        await second.requestAction({ action: "notify", reference: "order-2" });
        throw new Error("second unit failed");
      }),
    ).rejects.toThrow("second unit failed");

    expect([...store.rows.keys()]).toEqual([kept.id]);
    expect(JSON.stringify([...store.inbox.values()])).not.toContain("kept");
    expect([...store.inbox.values()][0]?.bodySealed.alg).toBe("aes-256-gcm");
    expect([...store.inbox.values()][0]?.bodySealed.bound).toBe(true);
    expect(await store.findById(randomUUID())).toBeNull();
    expect(await store.update(randomUUID(), { state: "refused" })).toBeNull();
    const openGuard = { messageId: null, canonicalKey: null, states: ["queued", "unavailable"] as const };
    expect(await store.claimUncertainAttempt(randomUUID(), 0, openGuard)).toBeNull();
    const finished = await store.insert({
      tenantId: "tenant-1",
      canonicalKey: "finished",
      actorId: "actor-a",
      action: "notify",
      reference: "done",
      occurrenceId: "occ-done",
      channel: "inbox",
      state: "committed",
    });
    expect(
      await store.claimUncertainAttempt(finished.id, finished.attemptFence, {
        messageId: null,
        canonicalKey: "finished",
        states: ["queued", "unavailable"],
      }),
    ).toBeNull();
    const waiting = await store.insert({
      tenantId: "tenant-1",
      canonicalKey: "waiting",
      actorId: "actor-a",
      action: "notify",
      reference: "wait",
      occurrenceId: "occ-wait",
      channel: "email",
      state: "unavailable",
    });
    const waitingGuard = { messageId: null, canonicalKey: "waiting", states: ["queued", "unavailable"] as const };
    expect(await store.markFirstAttempt(randomUUID(), new Date("2026-01-01T00:00:00.000Z"), openGuard)).toBeNull();
    const marked = await store.markFirstAttempt(waiting.id, new Date("2026-01-01T00:00:00.000Z"), waitingGuard);
    const replayed = await store.markFirstAttempt(waiting.id, new Date("2026-04-01T00:00:00.000Z"), waitingGuard);
    expect(replayed?.firstAttemptAt?.toISOString()).toBe(marked?.firstAttemptAt?.toISOString());
    const fenced = await store.claimUncertainAttempt(waiting.id, 0, waitingGuard);
    expect(fenced).toMatchObject({ state: "ambiguous", attemptFence: 1 });
    expect(
      await store.claimUncertainAttempt(waiting.id, 1, { ...waitingGuard, messageId: "other-message" }),
    ).toBeNull();
    expect(
      await store.update(waiting.id, { state: "accepted" }, {
        ...waitingGuard,
        messageId: "other-message",
        states: ["ambiguous"],
      }),
    ).toBeNull();
    expect((await store.findById(waiting.id))?.state).toBe("ambiguous");
    expect((await store.assignOwnedMessage(waiting.id, "own-message"))?.messageId).toBe("own-message");
    expect(await store.assignOwnedMessage(waiting.id, "other-message")).toBeNull();
    expect((await store.findById(waiting.id))?.messageId).toBe("own-message");
  });

  it("reports an inbox commit when its status write misses, and does not link email when that write misses", async () => {
    const inboxStore = new InMemoryAgentActionRepository();
    inboxStore.update = async (id) => {
      inboxStore.rows.delete(id);
      return null;
    };
    const inbox = sealedFacade(inboxStore, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("orphan"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });
    const inboxStatus = await inbox.requestAction({ action: "notify", reference: "order-1" });
    expect(inboxStatus).toMatchObject({ state: "committed", channel: "inbox" });
    expect(inboxStore.rows.size).toBe(0);
    expect(JSON.stringify([...inboxStore.inbox.values()])).not.toContain("orphan");
    expect([...inboxStore.inbox.values()][0]?.bodySealed.bound).toBe(true);

    const emailStore = new InMemoryAgentActionRepository();
    emailStore.assignOwnedMessage = async () => null;
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
    });
    let enqueues = 0;
    const email = sealedFacade(emailStore, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "occ-miss",
        channel: "email",
        email: emailInput(),
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: async (input, managed) => {
        enqueues += 1;
        return outpost.sendWithin(input, repos, { managedActionId: managed.actionId });
      },
    });
    await expect(email.requestAction({ action: "receipt", reference: "order-1" })).rejects.toThrow(
      /managed email is not bound/,
    );
    expect(enqueues).toBe(1);
    expect([...emailStore.rows.values()][0]?.messageId).toBeNull();
    expect(repos.outbox.messages.size).toBe(1);
  });

  it("reuses one managed email when the same occurrence is requested again", async () => {
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
    });
    let enqueues = 0;
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "occ-once",
        channel: "email",
        email: { ...emailInput(), metadata: { campaign: "receipt" } },
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: async (input, managed) => {
        enqueues += 1;
        expect(input.idempotencyKey.startsWith("opact1.")).toBe(true);
        expect(input.idempotencyKey).not.toContain("occ-once");
        expect(input.metadata).toEqual({ campaign: "receipt" });
        expect(managed.actionId).toEqual(expect.any(String));
        return outpost.sendWithin(input, repos, { managedActionId: managed.actionId });
      },
    });
    const first = await facade.requestAction({ action: "receipt", reference: "order-1" });
    const second = await facade.requestAction({ action: "receipt", reference: "order-1" });
    expect(second).toEqual(first);
    expect(enqueues).toBe(1);
    expect(repos.outbox.messages.size).toBe(1);
    const stored = [...repos.outbox.messages.values()][0]!;
    expect(stored.idempotencyKey.startsWith("opact1.")).toBe(true);
    expect([...store.rows.values()][0]?.messageId).toBe(stored.id);
    expect(stored.metadata).toMatchObject({
      campaign: "receipt",
      outpostManagedEmail: { actionId: [...store.rows.values()][0]?.id },
    });
    const again = await outpost.sendWithin(
      {
        ...emailInput(),
        idempotencyKey: stored.idempotencyKey,
        metadata: { campaign: "receipt" },
      },
      repos,
      { managedActionId: [...store.rows.values()][0]!.id },
    );
    expect(again).toMatchObject({ id: stored.id, deduplicated: true });
    expect(repos.outbox.messages.size).toBe(1);
    expect([...store.rows.values()][0]?.messageId).toBe(stored.id);
    expect(provider.sent).toEqual([]);
  });

  it("does not send when the managed action is missing, finished, ambiguous, or bound elsewhere", async () => {
    const missingProvider = new FakeEmailProvider();
    missingProvider.idempotentAcceptance = true;
    const missing = await dispatchManaged(missingProvider, "missing-row", { tick: false });
    missing.store.rows.clear();
    await missing.outpost.tickSend();
    expect(missingProvider.sent).toEqual([]);
    expect(await messageOf(missing)).toMatchObject({
      state: "failed",
      lastError: "managed email is not bound",
    });

    const ambiguousProvider = new FakeEmailProvider();
    ambiguousProvider.idempotentAcceptance = true;
    const ambiguous = await dispatchManaged(ambiguousProvider, "already-ambiguous", { tick: false });
    await ambiguous.store.update(ambiguous.status.id!, { state: "ambiguous" });
    await ambiguous.outpost.tickSend();
    expect(ambiguousProvider.sent).toEqual([]);
    expect([...ambiguous.store.rows.values()][0]?.state).toBe("ambiguous");
    expect(await messageOf(ambiguous)).toMatchObject({
      state: "failed",
      lastError: "acceptance_ambiguous",
    });

    const finishedProvider = new FakeEmailProvider();
    finishedProvider.idempotentAcceptance = true;
    const finished = await dispatchManaged(finishedProvider, "already-accepted", { tick: false });
    await finished.store.update(finished.status.id!, { state: "accepted" });
    await finished.outpost.tickSend();
    expect(finishedProvider.sent).toEqual([]);
    expect([...finished.store.rows.values()][0]?.state).toBe("accepted");
    expect(await messageOf(finished)).toMatchObject({
      state: "failed",
      lastError: "agent_action_not_sendable",
    });

    const reboundProvider = new FakeEmailProvider();
    reboundProvider.idempotentAcceptance = true;
    const rebound = await dispatchManaged(reboundProvider, "other-message", { tick: false });
    const reboundState = [...rebound.store.rows.values()][0]?.state;
    await rebound.store.update(rebound.status.id!, { messageId: randomUUID() });
    await rebound.outpost.tickSend();
    expect(reboundProvider.sent).toEqual([]);
    expect([...rebound.store.rows.values()][0]?.state).toBe(reboundState);
    expect(await messageOf(rebound)).toMatchObject({
      state: "failed",
      lastError: "managed email is not bound",
    });

    const lostFenceProvider = new FakeEmailProvider();
    const lostFence = await dispatchManaged(lostFenceProvider, "lost-fence", { tick: false });
    lostFence.store.claimUncertainAttempt = async () => null;
    await lostFence.outpost.tickSend();
    expect(lostFenceProvider.sent).toEqual([]);
    expect([...lostFence.store.rows.values()][0]?.state).toBe("queued");
    expect(await messageOf(lostFence)).toMatchObject({
      state: "failed",
      lastError: "acceptance_ambiguous",
    });

    const lostMarkProvider = new FakeEmailProvider();
    lostMarkProvider.idempotentAcceptance = true;
    const lostMark = await dispatchManaged(lostMarkProvider, "lost-mark", { tick: false });
    lostMark.store.markFirstAttempt = async () => null;
    await lostMark.outpost.tickSend();
    expect(lostMarkProvider.sent).toEqual([]);
    expect([...lostMark.store.rows.values()][0]?.firstAttemptAt).toBeNull();
    expect(await messageOf(lostMark)).toMatchObject({
      state: "failed",
      lastError: "acceptance_ambiguous",
    });
  });

  it("sends a managed email only after a temporary authorization gap closes", async () => {
    const provider = new FakeEmailProvider();
    provider.idempotentAcceptance = true;
    let decision: AgentAuthorization = "unavailable";
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      random: () => 0,
      agentActions: {
        repository: store,
        reauthorize: async () => decision,
      },
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "temp-occ",
        channel: "email",
        email: emailInput(),
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    const status = await facade.requestAction({ action: "receipt", reference: "temp-occ" });
    await outpost.tickSend();
    expect(provider.sent).toEqual([]);
    expect([...store.rows.values()][0]?.state).toBe("unavailable");
    expect([...repos.outbox.messages.values()][0]).toMatchObject({
      state: "queued",
      lastError: "agent_action_unavailable",
    });

    decision = "allow";
    await outpost.tickSend();
    expect(provider.sent).toHaveLength(1);
    expect(await facade.getActionStatus({ id: status.id! })).toMatchObject({
      state: "accepted",
      channel: "email",
    });
    expect([...repos.outbox.messages.values()][0]?.state).toBe("sent");
  });

  it("accepts one idempotent replay while the provider window is still open", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const provider = new FakeEmailProvider();
    provider.idempotentAcceptance = true;
    provider.idempotencyWindowMs = 60_000;
    provider.failNext("transient");
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
      random: () => 0,
      agentActions: {
        repository: store,
        reauthorize: async () => "allow",
      },
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "inside-window",
        channel: "email",
        email: emailInput(),
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    const status = await facade.requestAction({ action: "receipt", reference: "inside-window" });
    await outpost.tickSend();
    expect(provider.sent).toEqual([]);
    expect([...store.rows.values()][0]?.firstAttemptAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect([...repos.outbox.messages.values()][0]?.state).toBe("queued");

    clock.advance(59_999);
    await outpost.tickSend();
    expect(provider.sent).toHaveLength(1);
    expect(await facade.getActionStatus({ id: status.id! })).toMatchObject({
      state: "accepted",
      channel: "email",
    });
    expect([...store.rows.values()][0]?.firstAttemptAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("rejects reserved metadata from send and sendWithin and still delivers ordinary mail", async () => {
    const provider = new FakeEmailProvider();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
    });
    const reserved = [
      { outpostManagedEmail: { actionId: "missing-gate" } },
      { outpostManagedEmail: { actionId: "" } },
      { outpostManagedEmail: { actionId: "a".repeat(201) } },
      { outpostManagedEmail: { actionId: 15 } },
    ];
    for (const [index, metadata] of reserved.entries()) {
      await expect(
        outpost.send({ ...emailInput(`reserved-send-${index}`), metadata }),
      ).rejects.toThrow(ValidationError);
      await expect(
        outpost.sendWithin({ ...emailInput(`reserved-within-${index}`), metadata }, repos),
      ).rejects.toThrow(/reserved metadata is not accepted/);
    }
    expect(repos.outbox.messages.size).toBe(0);
    expect(provider.sent).toEqual([]);
    await expect(
      outpost.sendWithin(emailInput("blank-managed-id"), repos, { managedActionId: " " }),
    ).rejects.toThrow(/managed action id is required/);

    const ordinary = await outpost.send({
      ...emailInput("ordinary-metadata"),
      metadata: { campaign: "receipt" },
    });
    await outpost.tickSend();
    expect(provider.sent).toHaveLength(1);
    expect(await outpost.get(ordinary.id)).toMatchObject({ state: "sent" });
  });

  it("keeps a valid managed send and revocation, and does not mutate an unbound action", async () => {
    const provider = new FakeEmailProvider();
    provider.idempotentAcceptance = true;
    let decision: AgentAuthorization = "allow";
    let policyCalls = 0;
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      agentActions: {
        repository: store,
        reauthorize: async () => {
          policyCalls += 1;
          return decision;
        },
      },
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async (input) => ({
        decision: "allow",
        occurrenceId: input.reference,
        channel: "email",
        email: emailInput(),
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    const sent = await facade.requestAction({ action: "receipt", reference: "deliver-occ" });
    await outpost.tickSend();
    expect(provider.sent).toHaveLength(1);
    expect(await facade.getActionStatus({ id: sent.id! })).toMatchObject({
      state: "accepted",
      channel: "email",
    });

    decision = "refuse";
    const callsBeforeRevoke = policyCalls;
    const revoked = await facade.requestAction({ action: "receipt", reference: "revoke-occ" });
    await outpost.tickSend();
    expect(provider.sent).toHaveLength(1);
    expect(policyCalls).toBeGreaterThan(callsBeforeRevoke);
    expect(await facade.getActionStatus({ id: revoked.id! })).toMatchObject({ state: "refused" });
    const revokedRow = await store.findById(revoked.id!);
    expect(revokedRow?.state).toBe("refused");

    const smuggle = sealedFacade(new InMemoryAgentActionRepository(), {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "smuggle-occ",
        channel: "email",
        email: {
          ...emailInput(),
          metadata: { outpostManagedEmail: { actionId: sent.id } },
        },
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: async () => {
        throw new Error("enqueue should not run");
      },
    });
    await expect(
      smuggle.requestAction({ action: "receipt", reference: "smuggle-occ" }),
    ).rejects.toThrow(/reserved metadata is not accepted/);

    const parked = await dispatchManaged(new FakeEmailProvider(), "parked-occ", { tick: false });
    const victim = [...parked.store.rows.values()][0]!;
    const bystander = await parked.store.insert({
      tenantId: "tenant-1",
      canonicalKey: null,
      actorId: "actor-b",
      action: "receipt",
      reference: "other",
      occurrenceId: null,
      channel: null,
      state: "queued",
    });
    const real = [...parked.repos.outbox.messages.values()][0]!;
    parked.repos.outbox.messages.set(real.id, { ...real, state: "sent" });
    const misplacedId = randomUUID();
    parked.repos.outbox.messages.set(misplacedId, {
      ...real,
      id: misplacedId,
      idempotencyKey: "misplaced-message",
      state: "queued",
      providerMessageId: null,
      attempts: 0,
      lastError: null,
      metadata: { outpostManagedEmail: { actionId: victim.id } },
    });
    const malformedId = randomUUID();
    parked.repos.outbox.messages.set(malformedId, {
      ...real,
      id: malformedId,
      idempotencyKey: "malformed-marker",
      state: "queued",
      providerMessageId: null,
      attempts: 0,
      lastError: null,
      metadata: { outpostManagedEmail: { actionId: "" } },
    });
    parked.store.rows.set(victim.id, { ...victim, canonicalKey: "not-the-occurrence" });
    const before = actionSnapshot(parked.store);
    let unboundPolicy = 0;
    const unbound = await evaluateManagedEmailDispatch({
      repository: parked.store,
      reauthorize: async () => {
        unboundPolicy += 1;
        return "refuse";
      },
      idempotentAcceptance: true,
      now: new Date("2026-01-01T00:00:00.000Z"),
      outboxMessageId: misplacedId,
      actionId: victim.id,
    });
    expect(unbound).toEqual({ effect: "unbound" });
    expect(unboundPolicy).toBe(0);
    for (let n = 0; n < 4; n += 1) await parked.outpost.tickSend();
    expect(parked.provider.sent).toEqual([]);
    expect(actionSnapshot(parked.store)).toEqual(before);
    expect(await parked.outpost.get(misplacedId)).toMatchObject({
      state: "failed",
      lastError: "managed email is not bound",
    });
    expect(await parked.outpost.get(malformedId)).toMatchObject({
      state: "failed",
      lastError: "managed email dispatch is not configured",
    });
    expect((await parked.store.findById(bystander.id))?.state).toBe("queued");

    const unlinked = await parked.outpost.sendWithin(
      {
        ...emailInput(),
        idempotencyKey: agentEmailIdempotencyKey("tenant-1", "receipt", "stamped-unlinked"),
      },
      parked.repos,
      { managedActionId: victim.id },
    );
    await parked.outpost.tickSend();
    expect(await parked.outpost.get(unlinked.id)).toMatchObject({
      state: "failed",
      lastError: "managed email is not bound",
    });
    expect(actionSnapshot(parked.store)).toEqual(before);
  });

  it("refuses a bound managed email when the provider or reauthorize gate is missing", async () => {
    const missingProvider = await dispatchManaged(new FakeEmailProvider(), "no-provider-occ", {
      tick: false,
    });
    const parked = [...missingProvider.repos.outbox.messages.values()][0]!;
    missingProvider.repos.outbox.messages.set(parked.id, { ...parked, provider: "not-registered" });
    await missingProvider.outpost.tickSend();
    expect(missingProvider.provider.sent).toEqual([]);
    expect([...missingProvider.store.rows.values()][0]?.state).toBe("refused");
    expect(await messageOf(missingProvider)).toMatchObject({
      state: "failed",
      lastError: "managed email dispatch is not configured",
    });

    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    provider.idempotentAcceptance = true;
    const gated = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      agentActions: { repository: store },
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "gate-occ",
        channel: "email",
        email: emailInput(),
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        gated.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    const status = await facade.requestAction({ action: "receipt", reference: "gate-occ" });
    await gated.tickSend();
    expect(provider.sent).toEqual([]);
    expect(await facade.getActionStatus({ id: status.id! })).toMatchObject({ state: "refused" });
    expect([...repos.outbox.messages.values()][0]?.state).toBe("failed");
  });

  it("retries a managed email after a recoverable pre-dispatch failure and keeps the send if status update fails", async () => {
    const provider = new FakeEmailProvider();
    provider.idempotentAcceptance = true;
    provider.failNext("permanent");
    const permanent = await dispatchManaged(provider, "permanent-occ");
    expect(provider.sent).toEqual([]);
    expect([...permanent.store.rows.values()][0]?.state).toBe("failed");
    expect(await messageOf(permanent)).toMatchObject({ state: "failed" });

    let down = true;
    const retryProvider = new FakeEmailProvider();
    retryProvider.idempotentAcceptance = true;
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [retryProvider],
      recipientHmacKey: HMAC_KEY,
      random: () => 0,
      rateLimiter: {
        async acquire() {
          if (down) throw new Error("limiter down");
          return true;
        },
      },
      agentActions: {
        repository: store,
        reauthorize: async () => "allow",
      },
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "limiter-occ",
        channel: "email",
        email: emailInput(),
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    const status = await facade.requestAction({ action: "receipt", reference: "limiter-occ" });
    await outpost.tickSend();
    expect(retryProvider.sent).toEqual([]);
    expect([...store.rows.values()][0]?.state).toBe("unavailable");
    expect([...repos.outbox.messages.values()][0]?.state).toBe("queued");

    down = false;
    store.update = async () => {
      throw new Error("status store down");
    };
    await outpost.tickSend();
    expect(retryProvider.sent).toHaveLength(1);
    expect([...repos.outbox.messages.values()][0]?.state).toBe("sent");
    expect([...store.rows.values()][0]?.state).toBe("unavailable");
    expect(await facade.getActionStatus({ id: status.id! })).toMatchObject({
      state: "unavailable",
      channel: "email",
    });
  });

  it("keeps a managed action on its own message and rejects the reserved key from send", async () => {
    const provider = new FakeEmailProvider();
    provider.idempotentAcceptance = true;
    let policyCalls = 0;
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      agentActions: {
        repository: store,
        reauthorize: async () => {
          policyCalls += 1;
          return "refuse";
        },
      },
    });
    await expect(outpost.send(emailInput("opact1.synthetic"))).rejects.toThrow(/reserved idempotency key/);
    expect(repos.outbox.messages.size).toBe(0);
    const reserved = agentEmailIdempotencyKey("tenant-1", "receipt", "taken-occ");
    const prior = await outpost.send({
      ...emailInput("plain-row"),
      metadata: { campaign: "already-there" },
    });
    const stored = repos.outbox.messages.get(prior.id)!;
    repos.outbox.messages.set(prior.id, {
      ...stored,
      idempotencyKey: reserved,
      metadata: { [MANAGED_EMAIL_METADATA_KEY]: { actionId: "11111111-1111-4111-8111-111111111111" } },
    });
    const facade = sealedFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({
        decision: "allow",
        occurrenceId: "taken-occ",
        channel: "email",
        email: { ...emailInput("catalog-copy"), text: "catalog body" },
      }),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
    });
    await expect(
      facade.requestAction({ action: "receipt", reference: "taken-occ" }),
    ).rejects.toThrow(/already in use/);
    const action = [...store.rows.values()][0]!;
    expect(action.state).toBe("failed");
    expect(action.messageId).toBeNull();
    expect(repos.outbox.messages.size).toBe(1);
    expect(repos.outbox.messages.get(prior.id)?.metadata).toEqual({
      [MANAGED_EMAIL_METADATA_KEY]: { actionId: "11111111-1111-4111-8111-111111111111" },
    });
    await outpost.tickSend();
    expect(policyCalls).toBe(0);
    expect(provider.sent).toEqual([]);
    expect((await store.findById(action.id))?.state).toBe("failed");
    expect((await store.findById(action.id))?.messageId).toBeNull();
    expect((await outpost.get(prior.id)).state).toBe("failed");

    const blank = new InMemoryAgentActionRepository();
    const rejected = sealedFacade(blank, {
      principalId: "actor-a",
      tenantId: "ten\nant",
      resolve: async () => allowInbox(),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
    });
    await expect(rejected.requestAction({ action: "notify", reference: "order-1" })).rejects.toThrow(
      /tenantId is invalid/,
    );
    await expect(rejected.requestAction({ action: "no\nify", reference: "order-1" })).rejects.toThrow(
      /action is invalid/,
    );
    expect(blank.rows.size).toBe(0);
  });

  it("requires a real inbox encryptor and still sends ordinary mail", async () => {
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
    });
    const plain = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: new NoopEncryptor(),
      retention: outpost.deps.config.retention,
    });
    await expect(plain.requestAction({ action: "notify", reference: "plain" })).rejects.toThrow(
      /inbox encryption is required/,
    );
    const missing = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      retention: outpost.deps.config.retention,
    });
    await expect(missing.requestAction({ action: "notify", reference: "missing" })).rejects.toThrow(
      /inbox encryption is required/,
    );
    expect(store.rows.size).toBe(0);
    expect(store.inbox.size).toBe(0);
    const sent = await outpost.send({
      idempotencyKey: "legacy-mail",
      to: "buyer@example.com",
      subject: "Receipt",
      text: "legacy body",
    });
    await outpost.tickSend();
    expect((await outpost.get(sent.id)).state).toBe("sent");
    const emailSeal = await inboxEncryptor.seal("legacy body", { messageId: sent.id, column: "body" });
    expect(await inboxEncryptor.open(emailSeal, { messageId: sent.id, column: "body" })).toBe("legacy body");
    await expect(
      inboxEncryptor.open(emailSeal, {
        messageId: sent.id,
        column: "inbox",
        tenantId: "tenant-1",
        recipientRef: "user-1",
      }),
    ).rejects.toThrow();
    await expect(
      inboxEncryptor.seal("closed", { messageId: sent.id, column: "inbox", tenantId: "tenant-1" }),
    ).rejects.toThrow(/inbox seal context is required/);

    const brokenSeal = {
      alg: "aes-256-gcm",
      async seal() {
        throw new Error("key material");
      },
      async open() {
        return "key material";
      },
    };
    const failing = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("key material"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: brokenSeal,
      retention: { inboxTtlDays: 30 },
    });
    await expect(failing.requestAction({ action: "notify", reference: "seal-fails" })).rejects.toThrow(
      /inbox encryption is required/,
    );
    expect(JSON.stringify([...store.rows.values()])).not.toContain("key material");
    expect([...store.rows.values()][0]?.state).toBe("failed");
    expect(store.inbox.size).toBe(0);

    const unboundSeal = {
      alg: "aes-256-gcm",
      async seal() {
        return { alg: "aes-256-gcm", ciphertext: "", bound: false };
      },
      async open() {
        return "";
      },
    };
    const unbound = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({ ...allowInbox("unbound secret"), occurrenceId: "occ-unbound" }),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: unboundSeal,
      retention: { inboxTtlDays: 30 },
    });
    await expect(unbound.requestAction({ action: "notify", reference: "unbound" })).rejects.toThrow(
      /inbox encryption is required/,
    );
    expect(store.inbox.size).toBe(0);
    expect(JSON.stringify([...store.rows.values()])).not.toContain("unbound secret");

    const invalidTtl = createAgentActionFacade(new InMemoryAgentActionRepository(), {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: inboxEncryptor,
      retention: { inboxTtlDays: 0 },
    });
    await expect(invalidTtl.requestAction({ action: "notify", reference: "ttl" })).rejects.toThrow(
      /inboxTtlDays must be a positive finite number/,
    );
    expect(() =>
      createOutpost({
        repositories: inMemoryRepositories(),
        providers: [new FakeEmailProvider()],
        recipientHmacKey: HMAC_KEY,
        retention: { inboxTtlDays: Number.NaN },
      }),
    ).toThrow(/inboxTtlDays must be a positive finite number/);
  });

  it("opens an inbox body only for the bound tenant, recipient, and committed state", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const store = new InMemoryAgentActionRepository();
    let opens = 0;
    const countingOpen = {
      alg: inboxEncryptor.alg,
      seal: (plaintext: string, context?: Parameters<AesGcmEncryptor["seal"]>[1]) =>
        inboxEncryptor.seal(plaintext, context),
      async open(sealed: Parameters<AesGcmEncryptor["open"]>[0], context?: Parameters<AesGcmEncryptor["open"]>[1]) {
        opens += 1;
        return inboxEncryptor.open(sealed, context);
      },
    };
    const facade = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: inboxEncryptor,
      inboxOpen: countingOpen,
      clock,
      retention: { inboxTtlDays: 30 },
    });
    const status = await facade.requestAction({ action: "notify", reference: "order-1" });
    const stored = [...store.inbox.values()][0]!;
    expect(JSON.stringify(stored)).not.toContain("visible notice");
    expect(stored.bodySealed.bound).toBe(true);
    const page = await facade.readInbox({ recipientRef: "user-1" });
    expect(page).toMatchObject({ state: "allow", messages: [{ id: stored.id, body: "visible notice" }] });
    expect(opens).toBe(1);

    const action = store.rows.get(status.id!)!;
    store.rows.set(action.id, { ...action, state: "queued" });
    opens = 0;
    const parked = await facade.readInbox({ recipientRef: "user-1" });
    expect(parked).toEqual({ state: "allow", messages: [] });
    expect(opens).toBe(0);
    store.rows.set(action.id, action);

    const copyId = randomUUID();
    store.inbox.set(copyId, { ...stored, id: copyId, recipientRef: "user-2" });
    store.rows.set(action.id, { ...action, inboxMessageId: copyId });
    const mismatched = await facade.readInbox({ recipientRef: "user-2" });
    expect(mismatched).toEqual({ state: "allow", messages: [] });
    expect(JSON.stringify(mismatched)).not.toContain("visible notice");
    store.inbox.delete(copyId);
    store.rows.set(action.id, action);

    const otherKey = new AesGcmEncryptor(Buffer.alloc(32, 4), "rotated-inbox");
    const rotated = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: inboxEncryptor,
      inboxOpen: otherKey,
      clock,
      retention: { inboxTtlDays: 30 },
    });
    const hidden = await rotated.readInbox({ recipientRef: "user-1" });
    expect(hidden).toEqual({ state: "allow", messages: [] });

    store.inbox.set(stored.id, {
      ...stored,
      bodySealed: { alg: "plain", ciphertext: Buffer.from("closed-legacy", "utf8").toString("base64") },
    });
    const legacy = await facade.readInbox({ recipientRef: "user-1" });
    expect(legacy).toEqual({ state: "allow", messages: [] });
    expect(JSON.stringify(legacy)).not.toContain("closed-legacy");
    store.inbox.set(stored.id, stored);

    const closed = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: inboxEncryptor,
      clock,
      retention: { inboxTtlDays: 30 },
    });
    expect(await closed.readInbox({ recipientRef: "user-1" })).toEqual({ state: "unavailable" });

    const plainOpen = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: inboxEncryptor,
      inboxOpen: new NoopEncryptor(),
      clock,
      retention: { inboxTtlDays: 30 },
    });
    expect(await plainOpen.readInbox({ recipientRef: "user-1" })).toEqual({ state: "unavailable" });

    const refused = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "refuse",
      inboxSeal: inboxEncryptor,
      inboxOpen: inboxEncryptor,
      clock,
      retention: { inboxTtlDays: 30 },
    });
    expect(await refused.readInbox({ recipientRef: "user-1" })).toEqual({ state: "refused" });
    const unavailable = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "unavailable",
      inboxSeal: inboxEncryptor,
      inboxOpen: inboxEncryptor,
      clock,
      retention: { inboxTtlDays: 30 },
    });
    expect(await unavailable.readInbox({ recipientRef: "user-1" })).toEqual({ state: "unavailable" });

    store.rows.delete(action.id);
    expect(await facade.readInbox({ recipientRef: "user-1" })).toEqual({ state: "allow", messages: [] });
    store.rows.set(action.id, { ...action, channel: "email" });
    expect(await facade.readInbox({ recipientRef: "user-1" })).toEqual({ state: "allow", messages: [] });
    store.rows.set(action.id, { ...action, tenantId: "other-tenant" });
    expect(await facade.readInbox({ recipientRef: "user-1" })).toEqual({ state: "allow", messages: [] });
    store.rows.set(action.id, action);
    store.inbox.set(stored.id, { ...stored, bodySealed: { ...stored.bodySealed, bound: false } });
    expect(await facade.readInbox({ recipientRef: "user-1" })).toEqual({ state: "allow", messages: [] });
    store.inbox.set(stored.id, { ...stored, bodySealed: { ...stored.bodySealed, ciphertext: "" } });
    expect(await facade.readInbox({ recipientRef: "user-1" })).toEqual({ state: "allow", messages: [] });
    store.inbox.set(stored.id, stored);
  });

  it("makes an expired inbox unreadable before redaction and does not recreate it", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const store = new InMemoryAgentActionRepository();
    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
      agentActions: { repository: store },
      retention: { inboxTtlDays: 7, batchSize: 1, batchPauseMs: 0 },
    });
    const facade = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => allowInbox("visible notice"),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: inboxEncryptor,
      inboxOpen: inboxEncryptor,
      clock,
      retention: outpost.deps.config.retention,
    });
    expect(outpost.deps.config.retention.inboxTtlDays).toBe(7);
    const first = await facade.requestAction({ action: "notify", reference: "order-1" });
    const firstRow = [...store.inbox.values()][0]!;
    expect(firstRow.expiresAt.toISOString()).toBe("2026-01-08T00:00:00.000Z");
    const shorter = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
      agentActions: { repository: store },
      retention: { inboxTtlDays: 2, batchSize: 1, batchPauseMs: 0 },
    });
    const later = createAgentActionFacade(store, {
      principalId: "actor-a",
      tenantId: "tenant-1",
      resolve: async () => ({ ...allowInbox("later notice"), occurrenceId: "occ-later" }),
      authorize: async () => "allow",
      authorizeInbox: async () => "allow",
      inboxSeal: inboxEncryptor,
      inboxOpen: inboxEncryptor,
      clock,
      retention: shorter.deps.config.retention,
    });
    await later.requestAction({ action: "notify", reference: "order-2" });
    const secondRow = [...store.inbox.values()].find((row) => row.id !== firstRow.id)!;
    expect(firstRow.expiresAt.toISOString()).toBe("2026-01-08T00:00:00.000Z");
    expect(secondRow.expiresAt.toISOString()).toBe("2026-01-03T00:00:00.000Z");
    clock.advance(2 * 24 * 60 * 60 * 1000 - 1);
    const beforeShorter = await facade.readInbox({ recipientRef: "user-1" });
    expect(beforeShorter).toMatchObject({
      state: "allow",
      messages: expect.arrayContaining([
        expect.objectContaining({ id: firstRow.id, body: "visible notice" }),
        expect.objectContaining({ id: secondRow.id, body: "later notice" }),
      ]),
    });
    clock.advance(1);
    const atShorter = await facade.readInbox({ recipientRef: "user-1" });
    expect(atShorter).toMatchObject({
      state: "allow",
      messages: [expect.objectContaining({ id: firstRow.id, body: "visible notice" })],
    });
    expect(JSON.stringify(atShorter)).not.toContain("later notice");
    clock.advance(5 * 24 * 60 * 60 * 1000 - 1);
    const beforeLonger = await facade.readInbox({ recipientRef: "user-1" });
    expect(beforeLonger).toMatchObject({
      state: "allow",
      messages: [expect.objectContaining({ id: firstRow.id, body: "visible notice" })],
    });
    clock.advance(1);
    const expired = await facade.readInbox({ recipientRef: "user-1" });
    expect(expired).toEqual({ state: "allow", messages: [] });
    expect([...store.inbox.values()].every((row) => row.bodySealed.alg === "aes-256-gcm")).toBe(true);
    const report = await outpost.tickRetention();
    expect(report.inboxRedacted).toBe(2);
    expect([...store.inbox.values()].every((row) => row.bodySealed.alg === "redacted")).toBe(true);
    expect(JSON.stringify([...store.inbox.values()])).not.toContain("visible notice");
    expect(JSON.stringify([...store.inbox.values()])).not.toContain("later notice");
    const repeat = await outpost.tickRetention();
    expect(repeat.inboxRedacted).toBe(0);
    const replay = await facade.requestAction({ action: "notify", reference: "order-1" });
    expect(replay).toMatchObject({ id: first.id, state: "committed" });
    expect(store.inbox.size).toBe(2);
    expect([...store.inbox.values()].every((row) => row.bodySealed.alg === "redacted")).toBe(true);

    const now = new Date("2026-02-01T00:00:00.000Z");
    const batches = new InMemoryAgentActionRepository();
    const seal = {
      alg: "aes-256-gcm" as const,
      ciphertext: "YQ==",
      iv: "AQI",
      tag: "AQI",
      bound: true as const,
      keyId: "inbox-test",
    };
    await batches.insertInbox({
      id: randomUUID(),
      tenantId: "tenant-1",
      recipientRef: "user-1",
      actionId: randomUUID(),
      bodySealed: seal,
      expiresAt: new Date("2026-03-01T00:00:00.000Z"),
    });
    await batches.insertInbox({
      id: randomUUID(),
      tenantId: "tenant-1",
      recipientRef: "user-1",
      actionId: randomUUID(),
      bodySealed: seal,
      expiresAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    await batches.insertInbox({
      id: randomUUID(),
      tenantId: "tenant-1",
      recipientRef: "user-1",
      actionId: randomUUID(),
      bodySealed: seal,
      expiresAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    expect(await batches.redactExpiredInbox(now, 0)).toBe(0);
    expect(await batches.redactExpiredInbox(now, Number.NaN)).toBe(0);
    expect(await batches.redactExpiredInbox(now, 1)).toBe(1);
    expect(await batches.redactExpiredInbox(now, 10)).toBe(1);
    expect([...batches.inbox.values()].filter((row) => row.bodySealed.alg === "aes-256-gcm")).toHaveLength(1);

    const blocked = new InMemoryAgentActionRepository();
    const repositories = inMemoryRepositories();
    repositories.outbox.claimTerminalForPurge = async () => {
      throw new Error("retention wrote");
    };
    const retention = createOutpost({
      repositories,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
      agentActions: {
        repository: new Proxy(blocked, {
          get(target, prop, receiver) {
            if (prop === "redactExpiredInbox") return undefined;
            return Reflect.get(target, prop, receiver);
          },
        }),
      },
    });
    await expect(retention.tickRetention()).rejects.toThrow(
      /AgentActionRepository must implement redactExpiredInbox/,
    );

    const idle = createOutpost({
      repositories: inMemoryRepositories(),
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock,
      agentActions: { repository: new InMemoryAgentActionRepository() },
      retention: { batchSize: 0, batchPauseMs: 0 },
    });
    expect(await idle.tickRetention()).toMatchObject({ inboxRedacted: 0 });
  });
});

function actionSnapshot(store: InMemoryAgentActionRepository) {
  return [...store.rows.values()]
    .map((row) => ({
      id: row.id,
      state: row.state,
      messageId: row.messageId,
      attemptFence: row.attemptFence,
      firstAttemptAt: row.firstAttemptAt?.toISOString() ?? null,
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function emailInput(idempotencyKey = "ignored"): EnqueueInput {
  return {
    idempotencyKey,
    to: "buyer@example.com",
    subject: "Receipt",
    text: "secret body",
  };
}

async function dispatchManaged(
  provider: FakeEmailProvider,
  occurrenceId: string,
  options: { tick?: boolean } = {},
) {
  const store = new InMemoryAgentActionRepository();
  const repos = inMemoryRepositories();
  const outpost = createOutpost({
    repositories: repos,
    providers: [provider],
    recipientHmacKey: HMAC_KEY,
    agentActions: {
      repository: store,
      reauthorize: async () => "allow",
    },
  });
  const facade = sealedFacade(store, {
    principalId: "actor-a",
    tenantId: "tenant-1",
    resolve: async () => ({
      decision: "allow",
      occurrenceId,
      channel: "email",
      email: emailInput(),
    }),
    authorize: async () => "allow",
    authorizeInbox: async () => "refuse",
    enqueueEmail: (input, managed) =>
        outpost.sendWithin(input, repos, { managedActionId: managed.actionId }),
  });
  const status = await facade.requestAction({ action: "receipt", reference: occurrenceId });
  if (options.tick !== false) await outpost.tickSend();
  return { store, outpost, facade, provider, status, repos };
}

async function messageOf(managed: { repos: ReturnType<typeof inMemoryRepositories>; outpost: { get: (id: string) => Promise<{ state: string; lastError: string | null }> } }) {
  const id = [...managed.repos.outbox.messages.keys()][0]!;
  return managed.outpost.get(id);
}
