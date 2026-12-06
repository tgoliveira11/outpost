import { describe, it, expect, vi, afterEach } from "vitest";
import { SmtpEmailProvider } from "../src/adapters/providers/smtp.js";
import { FakeEmailProvider } from "../src/adapters/providers/fake.js";
import { ResendEmailProvider } from "../src/adapters/providers/resend.js";
import { InMemoryTemplateRenderer } from "../src/adapters/template/in-memory.js";
import { InMemoryRateLimiter, UnlimitedRateLimiter } from "../src/adapters/rate-limit/in-memory.js";
import {
  NoopEncryptor,
  AesGcmEncryptor,
  HybridSealEncryptor,
  HybridOpenEncryptor,
} from "../src/adapters/crypto/encryptors.js";
import { HmacRecipientHasher } from "../src/adapters/crypto/recipient-hasher.js";
import { SystemClock, UuidGenerator } from "../src/adapters/services/system.js";
import { ProviderError, WebhookVerificationError } from "../src/domain/errors.js";
import type { Clock } from "../src/ports/services.js";
import type { DispatchableMessage } from "../src/domain/message.js";

const msg = (over: Partial<DispatchableMessage> = {}): DispatchableMessage => ({
  id: "m1",
  to: "a@b.com",
  subject: "Subject",
  body: { html: "<p>hi</p>", text: "hi" },
  headers: {},
  metadata: {},
  ...over,
});

describe("SmtpEmailProvider", () => {
  it("sends via nodemailer jsonTransport and returns a message id", async () => {
    const provider = new SmtpEmailProvider({
      host: "localhost",
      port: 1025,
      from: "from@x.com",
      transportOptions: { jsonTransport: true }, // serialize instead of connecting
    });
    const receipt = await provider.send(msg());
    expect(receipt.providerMessageId).toBeTruthy();
  });

  it("has no webhooks", async () => {
    const provider = new SmtpEmailProvider({ host: "h", port: 25, from: "f@x.com" });
    await expect(provider.verifyWebhook({ headers: {}, rawBody: "" })).rejects.toThrow(WebhookVerificationError);
    expect(provider.name).toBe("smtp");
  });

  it("uses a custom provider name", () => {
    expect(new SmtpEmailProvider({ host: "h", port: 25, from: "f@x.com", name: "mailpit" }).name).toBe("mailpit");
  });

  it("requires TLS when auth is set and refuses options that disable verification", () => {
    const auth = { user: "u", pass: "p" };
    expect(() => new SmtpEmailProvider({ host: "h", port: 587, from: "f@x.com", auth })).toThrow(
      /requires secure: true/,
    );
    expect(
      () => new SmtpEmailProvider({ host: "h", port: 587, from: "f@x.com", auth, secure: false }),
    ).toThrow(/requires secure: true/);
    expect(
      () =>
        new SmtpEmailProvider({
          host: "h",
          port: 587,
          from: "f@x.com",
          auth,
          secure: false,
          name: "mailpit",
        }),
    ).toThrow(/requires secure: true/);
    expect(
      () =>
        new SmtpEmailProvider({
          host: "h",
          port: 465,
          from: "f@x.com",
          auth,
          secure: true,
          transportOptions: { url: "smtp://user:pass@127.0.0.1:25" },
        }),
    ).toThrow(/refuses transportOptions.url/);
    expect(
      () =>
        new SmtpEmailProvider({
          host: "h",
          port: 465,
          from: "f@x.com",
          auth,
          secure: true,
          transportOptions: { service: "Disroot" },
        }),
    ).toThrow(/refuses transportOptions.service/);
    expect(
      () =>
        new SmtpEmailProvider({
          host: "h",
          port: 1025,
          from: "f@x.com",
          transportOptions: { tls: { rejectUnauthorized: false } },
        }),
    ).toThrow(/rejectUnauthorized/);
    expect(
      () =>
        new SmtpEmailProvider({
          host: "localhost",
          port: 1025,
          from: "f@x.com",
          secure: false,
        }),
    ).not.toThrow();
    expect(
      () =>
        new SmtpEmailProvider({
          host: "localhost",
          port: 465,
          from: "f@x.com",
          auth,
          secure: true,
          transportOptions: { tls: { rejectUnauthorized: true } },
        }),
    ).not.toThrow();
  });

  it("keeps constructor host, port, secure, and auth ahead of transportOptions", async () => {
    const provider = new SmtpEmailProvider({
      host: "localhost",
      port: 465,
      secure: true,
      auth: { user: "u", pass: "p" },
      from: "from@x.com",
      transportOptions: {
        jsonTransport: true,
        secure: false,
        host: "evil.example",
        port: 25,
        auth: { user: "other", pass: "other" },
        tls: { servername: "localhost" },
      },
    });
    await provider.send(msg());
    const options = (provider as unknown as { transporter: { options: Record<string, unknown> } }).transporter
      .options;
    expect(options.host).toBe("localhost");
    expect(options.port).toBe(465);
    expect(options.secure).toBe(true);
    expect(options.auth).toEqual({ user: "u", pass: "p" });
    expect(options.jsonTransport).toBe(true);

    const clear = new SmtpEmailProvider({
      host: "localhost",
      port: 1025,
      from: "from@x.com",
      transportOptions: {
        jsonTransport: true,
        secure: true,
        auth: { user: "u", pass: "p" },
      },
    });
    await clear.send(msg());
    const clearOptions = (clear as unknown as { transporter: { options: Record<string, unknown> } }).transporter
      .options;
    expect(clearOptions.secure).toBe(false);
    expect(clearOptions.auth).toBeUndefined();
  });
});

describe("FakeEmailProvider", () => {
  it("accepts an optional id and occurredAt and rejects a bad pair", async () => {
    const provider = new FakeEmailProvider();
    const event = await provider.verifyWebhook({
      headers: {},
      rawBody: JSON.stringify({
        type: "delivered",
        providerMessageId: "pm-1",
        id: "evt-1",
        occurredAt: "2026-01-01T00:00:00.000Z",
      }),
    });
    expect(event.providerEventId).toBe("evt-1");
    expect(event.occurredAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");

    const fromMillis = await provider.verifyWebhook({
      headers: {},
      rawBody: JSON.stringify({
        type: "delivered",
        providerMessageId: "pm-2",
        occurredAt: 1_767_225_600_000,
      }),
    });
    expect(fromMillis.occurredAt).toBeInstanceOf(Date);

    await expect(
      provider.verifyWebhook({
        headers: {},
        rawBody: JSON.stringify({ type: "delivered", providerMessageId: "pm-3", id: 1 }),
      }),
    ).rejects.toThrow(/id must be a string/);
    await expect(
      provider.verifyWebhook({
        headers: {},
        rawBody: JSON.stringify({ type: "delivered", providerMessageId: "pm-3", occurredAt: "not-a-date" }),
      }),
    ).rejects.toThrow(/occurredAt is invalid/);
    await expect(
      provider.verifyWebhook({
        headers: {},
        rawBody: JSON.stringify({ type: "delivered", providerMessageId: "pm-3" }).replace(
          "}",
          ',"occurredAt":1e309}',
        ),
      }),
    ).rejects.toThrow(/occurredAt is invalid/);
    await expect(
      provider.verifyWebhook({
        headers: {},
        rawBody: JSON.stringify({ type: "delivered", providerMessageId: "pm-3", occurredAt: true }),
      }),
    ).rejects.toThrow(/occurredAt is invalid/);
  });
});

describe("ResendEmailProvider.send", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns the provider id on 200", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "re_1" }), { status: 200 })));
    const p = new ResendEmailProvider({ apiKey: "k", from: "f@x.com" });
    expect((await p.send(msg())).providerMessageId).toBe("re_1");
  });

  it("throws transient on 429 / 5xx", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("rate", { status: 429 })));
    const p = new ResendEmailProvider({ apiKey: "k", from: "f@x.com" });
    await expect(p.send(msg())).rejects.toMatchObject({ errorClass: "transient" });
  });

  it("throws permanent on 4xx", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad", { status: 422 })));
    const p = new ResendEmailProvider({ apiKey: "k", from: "f@x.com" });
    await expect(p.send(msg())).rejects.toMatchObject({ errorClass: "permanent" });
  });

  it("throws transient on a network error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNRESET"); }));
    const p = new ResendEmailProvider({ apiKey: "k", from: "f@x.com" });
    await expect(p.send(msg())).rejects.toBeInstanceOf(ProviderError);
  });

  it("rejects a webhook when no secret is configured", async () => {
    const p = new ResendEmailProvider({ apiKey: "k", from: "f@x.com" });
    await expect(p.verifyWebhook({ headers: {}, rawBody: "{}" })).rejects.toThrow(/secret/i);
  });
});

describe("InMemoryTemplateRenderer", () => {
  it("renders, escapes HTML vars, and picks the latest version", async () => {
    const r = new InMemoryTemplateRenderer([
      { id: "t", version: 1, subject: "Hi {{name}}", html: "<b>{{name}}</b>", text: "Hi {{name}}" },
      { id: "t", version: 2, subject: "v2 {{name}}", html: "<b>{{name}}</b>" },
    ]);
    const out = await r.render({ id: "t", vars: { name: "<script>" } });
    expect(out.subject).toBe("v2 <script>"); // subject not HTML-escaped
    expect(out.body.html).toBe("<b>&lt;script&gt;</b>"); // html escaped
  });

  it("renders a specific version and handles missing vars", async () => {
    const r = new InMemoryTemplateRenderer();
    r.register({ id: "x", version: 3, subject: "S {{a}}", text: "{{missing}}" });
    const out = await r.render({ id: "x", version: 3, vars: {} });
    expect(out.body.text).toBe("");
  });

  it("throws on unknown template / version", async () => {
    const r = new InMemoryTemplateRenderer();
    await expect(r.render({ id: "nope", vars: {} })).rejects.toThrow(/Unknown template/);
    r.register({ id: "x", version: 1, subject: "s" });
    await expect(r.render({ id: "x", version: 9, vars: {} })).rejects.toThrow(/version/);
  });
});

describe("InMemoryRateLimiter", () => {
  const fixedClock = (t: number): Clock => ({ now: () => new Date(t) });

  it("allows up to the budget then rejects, and refills over time", async () => {
    let t = 0;
    const limiter = new InMemoryRateLimiter({ global: { max: 2, windowMs: 1000 } }, { now: () => new Date(t) });
    expect(await limiter.acquire({ kind: "global" })).toBe(true);
    expect(await limiter.acquire({ kind: "global" })).toBe(true);
    expect(await limiter.acquire({ kind: "global" })).toBe(false); // empty
    t = 1000; // full refill
    expect(await limiter.acquire({ kind: "global" })).toBe(true);
  });

  it("is unlimited when no budget is configured for the scope", async () => {
    const limiter = new InMemoryRateLimiter({}, fixedClock(0));
    expect(await limiter.acquire({ kind: "provider", key: "resend" })).toBe(true);
  });

  it("UnlimitedRateLimiter always allows", async () => {
    expect(await new UnlimitedRateLimiter().acquire({ kind: "global" })).toBe(true);
    expect(await new UnlimitedRateLimiter().acquireAll([{ kind: "global" }])).toBe(true);
  });

  it("debits every configured scope only when all of them pass", async () => {
    const scopes = [
      { kind: "global" as const },
      { kind: "provider" as const, key: "resend" },
      { kind: "recipientDomain" as const, key: "example.com" },
    ];
    const limiter = new InMemoryRateLimiter(
      {
        global: { max: 5, windowMs: 60_000 },
        perProvider: { max: 5, windowMs: 60_000 },
        perRecipientDomain: { max: 1, windowMs: 60_000 },
      },
      fixedClock(0),
    );
    expect(await limiter.acquireAll(scopes)).toBe(true);
    expect(await limiter.acquireAll(scopes)).toBe(false);
    for (let i = 0; i < 4; i += 1) {
      expect(await limiter.acquire({ kind: "global" })).toBe(true);
      expect(await limiter.acquire({ kind: "provider", key: "resend" })).toBe(true);
    }
    expect(await limiter.acquire({ kind: "global" })).toBe(false);
    expect(await limiter.acquire({ kind: "provider", key: "resend" })).toBe(false);
  });

  it("does not debit a later scope when an earlier scope is empty", async () => {
    const limiter = new InMemoryRateLimiter(
      {
        global: { max: 0, windowMs: 60_000 },
        perProvider: { max: 2, windowMs: 60_000 },
      },
      fixedClock(0),
    );
    expect(
      await limiter.acquireAll([
        { kind: "global" },
        { kind: "provider", key: "resend" },
      ]),
    ).toBe(false);
    expect(await limiter.acquire({ kind: "provider", key: "resend" })).toBe(true);
    expect(await limiter.acquire({ kind: "provider", key: "resend" })).toBe(true);
    expect(await limiter.acquire({ kind: "provider", key: "resend" })).toBe(false);
  });

  it("leaves an unconfigured scope unlimited after a successful combined acquire", async () => {
    const limiter = new InMemoryRateLimiter(
      { global: { max: 1, windowMs: 60_000 } },
      fixedClock(0),
    );
    expect(
      await limiter.acquireAll([
        { kind: "global" },
        { kind: "provider", key: "resend" },
        { kind: "recipientDomain", key: "example.com" },
      ]),
    ).toBe(true);
    expect(
      await limiter.acquireAll([
        { kind: "global" },
        { kind: "provider", key: "resend" },
      ]),
    ).toBe(false);
    expect(await limiter.acquire({ kind: "provider", key: "resend" })).toBe(true);
    expect(await limiter.acquire({ kind: "provider", key: "resend" })).toBe(true);
  });
});

describe("encryptors", () => {
  it("NoopEncryptor round-trips base64 plaintext", async () => {
    const e = new NoopEncryptor();
    const sealed = await e.seal("hello");
    expect(sealed.alg).toBe("plain");
    expect(await e.open(sealed)).toBe("hello");
  });

  it("binds AES-GCM and hybrid ciphertext to the message and column", async () => {
    const key = Buffer.alloc(32, 3);
    const aes = new AesGcmEncryptor(key, "k1");
    const context = { messageId: "msg-1", column: "recipient" as const };
    const secret = "row-secret";
    const bound = await aes.seal(secret, context);
    expect(bound.bound).toBe(true);
    expect(bound.keyId).toBe("k1");
    expect(await aes.open(bound, context)).toBe(secret);
    await expect(aes.open(bound, { messageId: "msg-1", column: "body" })).rejects.toThrow();
    await expect(aes.open(bound, { messageId: "msg-2", column: "recipient" })).rejects.toThrow();
    await expect(aes.open(bound)).rejects.toThrow(/bound to a message/);
    await expect(aes.open({ ...bound, keyId: "other" }, context)).rejects.toThrow(/keyId/);
    expect(await aes.open({ ...bound, keyId: undefined }, context)).toBe(secret);

    const legacy = await aes.seal(secret);
    expect(legacy.bound).toBeUndefined();
    expect(await aes.open(legacy)).toBe(secret);
    expect(await aes.open(legacy, { messageId: "anywhere", column: "body" })).toBe(secret);

    const plain = await new NoopEncryptor().seal(secret);
    expect(await aes.open(plain, context)).toBe(secret);
    expect(await new NoopEncryptor().open(plain, { messageId: "x", column: "body" })).toBe(secret);

    const { generateKeyPairSync } = await import("node:crypto");
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const seal = new HybridSealEncryptor(publicKey, "k1");
    const open = new HybridOpenEncryptor(privateKey, "k1");
    const hybrid = await seal.seal(secret, { messageId: "msg-1", column: "body" });
    expect(await open.open(hybrid, { messageId: "msg-1", column: "body" })).toBe(secret);
    await expect(open.open(hybrid, { messageId: "msg-1", column: "recipient" })).rejects.toThrow();
    const legacyHybrid = await seal.seal(secret);
    expect(await open.open(legacyHybrid, { messageId: "other", column: "recipient" })).toBe(secret);

    try {
      await aes.open(bound, { messageId: "msg-2", column: "recipient" });
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });

  it("AesGcmEncryptor round-trips and rejects a bad key length", async () => {
    const e = new AesGcmEncryptor(Buffer.alloc(32, 1));
    const sealed = await e.seal("secret");
    expect(sealed.alg).toBe("aes-256-gcm");
    expect(await e.open(sealed)).toBe("secret");
    expect(await e.open(await new NoopEncryptor().seal("p"))).toBe("p"); // tolerates plain
    expect(() => new AesGcmEncryptor(Buffer.alloc(16))).toThrow();
  });

  it("hybrid enforces the seal/open split", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const seal = new HybridSealEncryptor(publicKey);
    const open = new HybridOpenEncryptor(privateKey);
    const sealed = await seal.seal("classified");
    expect(await open.open(sealed)).toBe("classified");
    await expect(seal.open(sealed)).rejects.toThrow(/cannot decrypt/i); // web tier can't read
    await expect(open.seal()).rejects.toThrow(/read-only/i); // worker doesn't seal
  });
});

describe("HmacRecipientHasher", () => {
  it("is deterministic, case/space-insensitive, and constant-time comparable", () => {
    const h = new HmacRecipientHasher("a-key-with-enough-entropy-1234567");
    expect(h.hash("A@B.com")).toBe(h.hash(" a@b.com "));
    expect(HmacRecipientHasher.equals(h.hash("a@b.com"), h.hash("a@b.com"))).toBe(true);
    expect(HmacRecipientHasher.equals("a", "bb")).toBe(false);
    expect(() => new HmacRecipientHasher("short")).toThrow();
  });
});

describe("system services", () => {
  it("SystemClock returns a Date and UuidGenerator a uuid", () => {
    expect(new SystemClock().now()).toBeInstanceOf(Date);
    expect(new UuidGenerator().generate()).toMatch(/^[0-9a-f-]{36}$/);
  });
});
