import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import {
  createDrizzleAgentScope,
  DrizzleAgentActionRepository,
} from "../src/adapters/drizzle/agent-actions.js";
import type { OutpostDb } from "../src/adapters/drizzle/db.js";
import { agentActions, inboxMessages } from "../src/adapters/drizzle/schema.js";
import type { NewAgentAction } from "../src/ports/agent-actions.js";
import { createTestDb } from "./helpers/pglite-db.js";

let db: OutpostDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

function canonicalRow(overrides: Partial<NewAgentAction> & { canonicalKey: string }): NewAgentAction & {
  canonicalKey: string;
} {
  return {
    tenantId: "tenant-1",
    actorId: "actor-1",
    action: "notify",
    reference: "order-1",
    occurrenceId: "occ-1",
    channel: "inbox",
    state: "queued",
    ...overrides,
  };
}

describe("DrizzleAgentActionRepository insertCanonical", () => {
  it("replays the canonical id inside the host transaction and can still write before rollback", async () => {
    const canonicalKey = "tenant-1:notify:occ-1";
    const firstId = randomUUID();
    const inboxId = randomUUID();

    await expect(
      db.transaction(async (tx) => {
        const handle = tx as unknown as OutpostDb;
        const actions = new DrizzleAgentActionRepository(handle);
        await actions.withCanonical(canonicalKey, async () => {
          const created = await actions.insertCanonical(
            canonicalRow({ id: firstId, canonicalKey }),
          );
          const replayed = await actions.insertCanonical(
            canonicalRow({
              id: randomUUID(),
              canonicalKey,
              actorId: "actor-2",
              reference: "order-2",
            }),
          );

          expect(created.created).toBe(true);
          expect(created.record.id).toBe(firstId);
          expect(replayed.created).toBe(false);
          expect(replayed.record.id).toBe(firstId);
          expect(replayed.record.tenantId).toBe("tenant-1");
          expect(replayed.record).not.toHaveProperty("body");

          const inbox = await actions.insertInbox({
            id: inboxId,
            tenantId: "tenant-1",
            recipientRef: "user-1",
            actionId: replayed.record.id,
            bodySealed: sealedBody("one"),
            expiresAt: new Date("2026-02-01T00:00:00.000Z"),
          });
          expect(inbox.id).toBe(inboxId);
          expect(inbox.actionId).toBe(firstId);
        });

        const [actionCount] = await handle.select({ value: count() }).from(agentActions);
        const [inboxCount] = await handle.select({ value: count() }).from(inboxMessages);
        expect(actionCount?.value).toBe(1);
        expect(inboxCount?.value).toBe(1);
        throw new Error("rollback canonical transaction");
      }),
    ).rejects.toThrow("rollback canonical transaction");

    const [actionsLeft] = await db
      .select({ value: count() })
      .from(agentActions)
      .where(eq(agentActions.canonicalKey, canonicalKey));
    const [inboxLeft] = await db.select({ value: count() }).from(inboxMessages);
    expect(actionsLeft?.value).toBe(0);
    expect(inboxLeft?.value).toBe(0);
  });

  it("does not treat a primary-key collision as a successful canonical replay", async () => {
    const id = randomUUID();

    await expect(
      db.transaction(async (tx) => {
        const actions = new DrizzleAgentActionRepository(tx as unknown as OutpostDb);
        await actions.insertCanonical(canonicalRow({ id, canonicalKey: "key-a" }));
        await actions.insertCanonical(canonicalRow({ id, canonicalKey: "key-b", occurrenceId: "occ-2" }));
      }),
    ).rejects.toThrow();

    const [actionsLeft] = await db.select({ value: count() }).from(agentActions);
    expect(actionsLeft?.value).toBe(0);
  });

  it("does not replay a canonical key that belongs to another tenant", async () => {
    const actions = createDrizzleAgentScope(db).actions;
    await actions.insertCanonical(canonicalRow({ canonicalKey: "shared-key", tenantId: "tenant-1" }));

    await expect(
      actions.insertCanonical(
        canonicalRow({
          canonicalKey: "shared-key",
          tenantId: "tenant-2",
          occurrenceId: "occ-2",
        }),
      ),
    ).rejects.toThrow("canonical agent action did not resolve to a tenant row");

    const [left] = await db.select({ value: count() }).from(agentActions);
    expect(left?.value).toBe(1);
    const [owner] = await db.select().from(agentActions).where(eq(agentActions.tenantId, "tenant-1"));
    expect(owner?.tenantId).toBe("tenant-1");
  });
});

describe("DrizzleAgentActionRepository scope", () => {
  it("reads, updates, and fences only the rows in that scope", async () => {
    const { actions } = createDrizzleAgentScope(db);
    const inserted = await actions.insert({
      tenantId: "tenant-1",
      canonicalKey: null,
      actorId: "actor-1",
      action: "notify",
      reference: "order-1",
      occurrenceId: null,
      channel: null,
      state: "queued",
    });
    expect(inserted.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(await actions.findById(randomUUID())).toBeNull();
    expect(await actions.update(randomUUID(), { state: "refused" })).toBeNull();

    const paused = await actions.update(inserted.id, { state: "unavailable" });
    expect(paused?.state).toBe("unavailable");
    const insertedGuard = { messageId: null, canonicalKey: null, states: ["queued", "unavailable"] as const };
    const claimed = await actions.claimUncertainAttempt(inserted.id, 0, insertedGuard);
    expect(claimed).toMatchObject({ state: "ambiguous", attemptFence: 1 });
    expect(await actions.claimUncertainAttempt(inserted.id, 0, insertedGuard)).toBeNull();

    const finished = await actions.insert({
      tenantId: "tenant-1",
      canonicalKey: "finished-key",
      actorId: "actor-1",
      action: "notify",
      reference: "done",
      occurrenceId: "occ-done",
      channel: "inbox",
      state: "committed",
    });
    expect(
      await actions.claimUncertainAttempt(finished.id, 0, {
        messageId: null,
        canonicalKey: "finished-key",
        states: ["queued", "unavailable"],
      }),
    ).toBeNull();

    const email = await actions.insert({
      tenantId: "tenant-1",
      canonicalKey: "email-key",
      actorId: "actor-1",
      action: "receipt",
      reference: "order-9",
      occurrenceId: "occ-email",
      channel: "email",
      state: "queued",
    });
    const firstAt = new Date("2026-01-01T00:00:00.000Z");
    const emailGuard = { messageId: null, canonicalKey: "email-key", states: ["queued"] as const };
    expect(
      await actions.update(email.id, { state: "failed" }, {
        ...emailGuard,
        messageId: "00000000-0000-4000-8000-000000000099",
      }),
    ).toBeNull();
    expect((await actions.findById(email.id))?.state).toBe("queued");
    const marked = await actions.markFirstAttempt(email.id, firstAt, emailGuard);
    const replayed = await actions.markFirstAttempt(email.id, new Date("2026-06-01T00:00:00.000Z"), emailGuard);
    expect(replayed?.firstAttemptAt?.toISOString()).toBe(marked?.firstAttemptAt?.toISOString());
    expect(marked?.firstAttemptAt?.toISOString()).toBe(firstAt.toISOString());
    expect(await actions.markFirstAttempt(randomUUID(), firstAt, emailGuard)).toBeNull();
    const ownId = "00000000-0000-4000-8000-000000000001";
    expect((await actions.assignOwnedMessage(email.id, ownId))?.messageId).toBe(ownId);
    expect(await actions.assignOwnedMessage(email.id, "00000000-0000-4000-8000-000000000002")).toBeNull();
    expect((await actions.findById(email.id))?.messageId).toBe(ownId);

    const visible = await actions.insertInbox({
      id: randomUUID(),
      tenantId: "tenant-1",
      recipientRef: "user-1",
      actionId: inserted.id,
      bodySealed: sealedBody("scoped"),
      expiresAt: new Date("2026-02-01T00:00:00.000Z"),
    });
    expect(visible.id).toMatch(/-/);
    await actions.insertInbox({
      id: randomUUID(),
      tenantId: "tenant-2",
      recipientRef: "user-1",
      actionId: inserted.id,
      bodySealed: sealedBody("other-tenant"),
      expiresAt: new Date("2026-02-01T00:00:00.000Z"),
    });
    await actions.insertInbox({
      id: randomUUID(),
      tenantId: "tenant-1",
      recipientRef: "user-2",
      actionId: inserted.id,
      bodySealed: sealedBody("other-recipient"),
      expiresAt: new Date("2026-02-01T00:00:00.000Z"),
    });
    const page = await actions.listInbox("tenant-1", "user-1");
    expect(page.map((row) => row.bodySealed.ciphertext)).toEqual(["c2NvcGVk"]);
    expect(JSON.stringify(page)).not.toContain("scoped");
    expect(page[0]?.actionId).toBe(inserted.id);

    const expired = await actions.insertInbox({
      id: randomUUID(),
      tenantId: "tenant-1",
      recipientRef: "user-1",
      actionId: inserted.id,
      bodySealed: sealedBody("due"),
      expiresAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(await actions.redactExpiredInbox(new Date("2026-01-15T00:00:00.000Z"), 0)).toBe(0);
    expect(await actions.redactExpiredInbox(new Date("2026-01-15T00:00:00.000Z"), 1)).toBe(1);
    expect((await actions.listInbox("tenant-1", "user-1")).find((row) => row.id === expired.id)?.bodySealed).toEqual({
      alg: "redacted",
      ciphertext: "",
    });
    expect(await actions.redactExpiredInbox(new Date("2026-01-15T00:00:00.000Z"), 10)).toBe(0);
    const stillVisible = await actions.listInbox("tenant-1", "user-1");
    expect(stillVisible.find((row) => row.id === visible.id)?.bodySealed.ciphertext).toBe("c2NvcGVk");
  });
});

function sealedBody(token: string) {
  return {
    alg: "aes-256-gcm",
    ciphertext: Buffer.from(token, "utf8").toString("base64"),
    iv: "AQI",
    tag: "AQI",
    keyId: "inbox-test",
    bound: true as const,
  };
}
