import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { createOutpost } from "../src/index.js";
import { OutpostRouter } from "../src/http/handlers.js";
import { ResendEmailProvider } from "../src/adapters/providers/resend.js";
import { FakeClock, inMemoryRepositories } from "../src/testing/index.js";

/** Build a valid Svix signature for a payload, as Resend would. */
function sign(secret: string, id: string, ts: string, body: string): string {
  const secretBytes = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const sig = createHmac("sha256", secretBytes).update(`${id}.${ts}.${body}`).digest("base64");
  return `v1,${sig}`;
}

const SECRET = `whsec_${Buffer.from("super-secret-signing-key-bytes!!").toString("base64")}`;

describe("Resend webhook verification (Svix)", () => {
  const provider = new ResendEmailProvider({ apiKey: "x", from: "a@b.com", webhookSecret: SECRET });

  it("accepts and normalizes a correctly-signed delivered event", async () => {
    const body = JSON.stringify({ type: "email.delivered", data: { email_id: "abc123", to: ["x@y.com"] } });
    const id = "msg_1";
    const ts = "1700000000";
    const event = await provider.verifyWebhook({
      headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": sign(SECRET, id, ts, body) },
      rawBody: body,
    });
    expect(event?.type).toBe("delivered");
    expect(event?.providerMessageId).toBe("abc123");
    expect(event?.providerEventId).toBe(id);
    expect(event?.verifiedAt).toEqual(new Date(Number(ts) * 1000));
  });

  it("rejects a signed non-numeric svix timestamp", async () => {
    const body = JSON.stringify({ type: "email.delivered", data: { email_id: "abc123", to: ["x@y.com"] } });
    const id = "msg_bad_ts";
    const ts = "not-a-timestamp";
    await expect(
      provider.verifyWebhook({
        headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": sign(SECRET, id, ts, body) },
        rawBody: body,
      }),
    ).rejects.toThrow();
  });

  it("rejects a signed svix timestamp that is not a safe integer", async () => {
    const body = JSON.stringify({ type: "email.delivered", data: { email_id: "abc123", to: ["x@y.com"] } });
    const id = "msg_huge_ts";
    const ts = "9".repeat(20);
    await expect(
      provider.verifyWebhook({
        headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": sign(SECRET, id, ts, body) },
        rawBody: body,
      }),
    ).rejects.toThrow(/unix time/);
  });

  it("rejects a tampered body", async () => {
    const id = "msg_2";
    const ts = "1700000000";
    const signature = sign(SECRET, id, ts, JSON.stringify({ type: "email.delivered", data: { email_id: "abc" } }));
    await expect(
      provider.verifyWebhook({
        headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": signature },
        rawBody: JSON.stringify({ type: "email.bounced", data: { email_id: "evil" } }), // swapped
      }),
    ).rejects.toThrow(/signature/i);
  });

  it("rejects when signature headers are missing", async () => {
    await expect(
      provider.verifyWebhook({ headers: {}, rawBody: "{}" }),
    ).rejects.toThrow(/signature/i);
  });

  it("rejects a webhook secret that decodes to zero bytes before checking the signature", async () => {
    const headers = { "svix-id": "msg_empty", "svix-timestamp": "1700000000", "svix-signature": "v1,aaaa" };
    const body = "{}";
    for (const webhookSecret of ["whsec_", "!!!"]) {
      const emptyKey = new ResendEmailProvider({ apiKey: "x", from: "a@b.com", webhookSecret });
      await expect(emptyKey.verifyWebhook({ headers, rawBody: body })).rejects.toThrow(/zero bytes/);
    }
    const oneByte = new ResendEmailProvider({ apiKey: "x", from: "a@b.com", webhookSecret: "whsec_YQ==" });
    await expect(oneByte.verifyWebhook({ headers, rawBody: body })).rejects.toThrow(/signature mismatch/i);
    const unset = new ResendEmailProvider({ apiKey: "x", from: "a@b.com", webhookSecret: "" });
    await expect(unset.verifyWebhook({ headers, rawBody: body })).rejects.toThrow(/not configured/);
  });

  async function verifySigned(payload: object) {
    const body = JSON.stringify(payload);
    const id = "msg";
    const ts = "1700000000";
    return provider.verifyWebhook({
      headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": sign(SECRET, id, ts, body) },
      rawBody: body,
    });
  }

  it("maps bounced (hard vs transient), complained, and opened events", async () => {
    const hard = await verifySigned({ type: "email.bounced", data: { email_id: "e1", bounce: { type: "Permanent" } } });
    expect(hard?.type).toBe("bounced");
    expect(hard?.isHardBounce).toBe(true);

    const soft = await verifySigned({ type: "email.bounced", data: { email_id: "e2", bounce: { type: "Transient" } } });
    expect(soft?.isHardBounce).toBe(false);

    expect((await verifySigned({ type: "email.complained", data: { email_id: "e3" } }))?.type).toBe("complained");
    expect((await verifySigned({ type: "email.opened", data: { email_id: "e4" } }))?.type).toBe("opened");
    const failed = await verifySigned({
      type: "email.failed",
      created_at: "2026-01-01T00:00:00.000Z",
      data: { email_id: "e7" },
    });
    expect(failed?.type).toBe("failed");
    expect(failed?.occurredAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(failed?.recipient).toBeUndefined();
  });

  it("accepts a bare signature token and reads headers supplied as arrays", async () => {
    const body = JSON.stringify({ type: "email.delivered", data: { email_id: "e8", to: ["x@y.com"] } });
    const id = "msg_plain";
    const ts = "1700000000";
    const signature = sign(SECRET, id, ts, body).replace(/^v1,/, "");
    const bare = await provider.verifyWebhook({
      headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": signature },
      rawBody: body,
    });
    expect(bare?.providerMessageId).toBe("e8");
    await expect(
      provider.verifyWebhook({
        headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": "not-a-signature" },
        rawBody: body,
      }),
    ).rejects.toThrow(/signature mismatch/i);
    await expect(
      provider.verifyWebhook({
        headers: { "svix-id": [], "svix-timestamp": ts, "svix-signature": `v1,${signature}` },
        rawBody: body,
      }),
    ).rejects.toThrow(/Missing Svix/);
    const event = await provider.verifyWebhook({
      headers: { "svix-id": [id], "svix-timestamp": [ts], "svix-signature": [sign(SECRET, id, ts, body)] },
      rawBody: body,
    });
    expect(event?.providerMessageId).toBe("e8");
  });

  it("returns null for ignored event names and still rejects other unmapped names", async () => {
    expect(await verifySigned({ type: "email.sent", data: { email_id: "e5" } })).toBeNull();
    expect(await verifySigned({ type: "email.clicked" })).toBeNull();
    expect(await verifySigned({ type: "email.delivery_delayed", data: {} })).toBeNull();
    await expect(verifySigned({ type: "email.scheduled", data: { email_id: "e6" } })).rejects.toThrow(/Unhandled/);
    await expect(verifySigned({ type: "email.delivered", data: {} })).rejects.toThrow(/missing email id/);
  });
});

describe("Resend webhook ingest freshness", () => {
  const HMAC_KEY = "test-key-at-least-16-bytes-long-aaaa";

  function signedDelivered(providerMessageId: string, ts: string) {
    const body = JSON.stringify({
      type: "email.delivered",
      data: { email_id: providerMessageId, to: ["fresh@example.com"] },
    });
    const id = `msg_${providerMessageId}`;
    return {
      headers: {
        "svix-id": id,
        "svix-timestamp": ts,
        "svix-signature": sign(SECRET, id, ts, body),
      },
      rawBody: body,
    };
  }

  async function sentWithProviderId(providerMessageId: string, clock: FakeClock) {
    const repos = inMemoryRepositories(clock);
    const provider = new ResendEmailProvider({
      apiKey: "x",
      from: "a@b.com",
      webhookSecret: SECRET,
    });
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      clock,
    });
    const { id } = await outpost.send({
      idempotencyKey: `resend-${providerMessageId}`,
      to: "fresh@example.com",
      subject: "S",
      text: "t",
    });
    await repos.outbox.updateState(id, { state: "sent", providerMessageId });
    return { outpost, repos, id };
  }

  it("rejects a timestamp more than five minutes from the clock before storing anything", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const providerMessageId = "email_stale";
    const { outpost, repos, id } = await sentWithProviderId(providerMessageId, clock);
    const ts = String(Math.floor(clock.now().getTime() / 1000) + 301);

    await expect(
      outpost.webhook("resend", signedDelivered(providerMessageId, ts)),
    ).rejects.toThrow(/timestamp|stale/i);

    expect((await outpost.get(id)).state).toBe("sent");
    expect(repos.webhookEvents.events).toHaveLength(0);
    const types = (await repos.audit.listForMessage(id)).map((event) => event.eventType);
    expect(types).not.toContain("webhook_delivered");
  });

  it("delivers when the timestamp is five minutes from the clock and matches the outbox id", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const providerMessageId = "email_boundary";
    const { outpost, id } = await sentWithProviderId(providerMessageId, clock);
    const ts = String(Math.floor(clock.now().getTime() / 1000) + 300);

    await outpost.webhook("resend", signedDelivered(providerMessageId, ts));
    expect((await outpost.get(id)).state).toBe("delivered");
  });

  it("acknowledges signed tracking events without changing state", async () => {
    const clock = new FakeClock(new Date("2026-01-01T00:00:00.000Z"));
    const providerMessageId = "email_ignored";
    const { outpost, repos, id } = await sentWithProviderId(providerMessageId, clock);
    const router = new OutpostRouter(outpost);
    const ts = String(Math.floor(clock.now().getTime() / 1000));

    for (const type of ["email.sent", "email.clicked", "email.delivery_delayed"] as const) {
      const body = JSON.stringify({ type, data: { email_id: providerMessageId } });
      const svixId = `msg_${type}`;
      const res = await router.webhook(
        new Request("http://localhost/webhooks/resend", {
          method: "POST",
          headers: {
            "svix-id": svixId,
            "svix-timestamp": ts,
            "svix-signature": sign(SECRET, svixId, ts, body),
          },
          body,
        }),
        "resend",
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ accepted: true, messageId: null, note: "ignored" });
    }

    expect((await outpost.get(id)).state).toBe("sent");
    expect(await outpost.isSuppressed("fresh@example.com")).toBe(false);
    expect(repos.webhookEvents.events).toHaveLength(0);
    const types = (await repos.audit.listForMessage(id)).map((event) => event.eventType);
    expect(types).not.toContain("webhook_delivered");
    expect(types).not.toContain("webhook_opened");
    expect(types).not.toContain("webhook_bounced");
  });
});
