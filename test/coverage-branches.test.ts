import { generateKeyPairSync } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { createOutpost } from "../src/index.js";
import { inMemoryRepositories, FakeEmailProvider, FakeClock, InMemoryConfigOverrideRepository } from "../src/testing/index.js";
import { DispatchMessage } from "../src/application/dispatch-message.js";
import { ConsoleLogger, NoopLogger } from "../src/adapters/observability/logger.js";
import { AesGcmEncryptor, HybridOpenEncryptor, HybridSealEncryptor, NoopEncryptor } from "../src/adapters/crypto/encryptors.js";
import { SmtpEmailProvider } from "../src/adapters/providers/smtp.js";
import { ResendEmailProvider } from "../src/adapters/providers/resend.js";
import { SendWorker } from "../src/workers/send-worker.js";
import { createConfigOverrideService } from "../src/modules/admin/services/config-override-service.js";
import type { ProviderReceipt } from "../src/ports/email-provider.js";
import type { DispatchableMessage } from "../src/domain/message.js";

const HMAC = "test-key-at-least-16-bytes-long-aaaa";
const base = () => ({ repositories: inMemoryRepositories(), providers: [new FakeEmailProvider()], recipientHmacKey: HMAC });

describe("createOutpost branches", () => {
  it("throws on empty providers", () => {
    expect(() => createOutpost({ ...base(), providers: [] })).toThrow(/at least one provider/);
  });

  it("throws when defaultProvider is not in the list", () => {
    expect(() => createOutpost({ ...base(), defaultProvider: "ghost" })).toThrow(/not in the providers list/);
  });

  it("honors an explicit defaultProvider", async () => {
    const a = new FakeEmailProvider("a");
    const b = new FakeEmailProvider("b");
    const outpost = createOutpost({ repositories: inMemoryRepositories(), providers: [a, b], defaultProvider: "b", recipientHmacKey: HMAC });
    await outpost.send({ idempotencyKey: "p", to: "x@y.com", subject: "s", text: "t" });
    await outpost.tickSend();
    expect(b.sent.length).toBe(1);
    expect(a.sent.length).toBe(0);
  });

  it("accepts a bring-your-own encryptor pair", async () => {
    const noop = new NoopEncryptor();
    const outpost = createOutpost({ ...base(), encryption: { sealEncryptor: noop, openEncryptor: noop } });
    const r = await outpost.send({ idempotencyKey: "byo", to: "x@y.com", subject: "s", text: "t" });
    expect(r.state).toBe("queued");
  });

  it("builds an in-memory rate limiter when rateLimits are set", async () => {
    const outpost = createOutpost({ ...base(), rateLimits: { global: { max: 5, windowMs: 1000 } } });
    await outpost.send({ idempotencyKey: "rl", to: "x@y.com", subject: "s", text: "t" });
    await outpost.tickSend();
    expect(outpost.deps.config.rateLimits.global?.max).toBe(5);
  });

  it("accepts custom services (logger, random, sanitizeHtml, mxResolver, rateLimiter)", () => {
    const outpost = createOutpost({
      ...base(),
      logger: new NoopLogger(),
      random: () => 0.1,
      sanitizeHtml: (h) => h,
      mxResolver: { resolveMx: async () => ["mx"] },
      rateLimiter: { acquire: async () => true },
      ids: { generate: () => "id" },
      defaultActor: "tester",
    });
    expect(outpost.deps.logger).toBeInstanceOf(NoopLogger);
  });

  it("defaults a DNS MX resolver when mx validation is on", () => {
    const outpost = createOutpost({ ...base(), domainValidation: { mx: true } });
    expect(outpost.deps.mxResolver).toBeDefined();
  });

  it("accepts a symmetric key as a base64 string", async () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    const outpost = createOutpost({ ...base(), encryption: { mode: "symmetric", key } });
    const { id } = await outpost.send({ idempotencyKey: "sym", to: "x@y.com", subject: "s", text: "secret" });
    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("sent");
  });

  it("accepts a symmetric key that is already raw bytes", async () => {
    const outpost = createOutpost({
      ...base(),
      encryption: { mode: "symmetric", key: Buffer.alloc(32, 7), keyId: "raw" },
    });
    const { id } = await outpost.send({ idempotencyKey: "raw-key", to: "x@y.com", subject: "s", text: "secret" });
    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("sent");
  });
});

describe("dispatch branches", () => {
  it("requeues as rate_limited when the limiter rejects", async () => {
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: inMemoryRepositories(),
      providers: [provider],
      recipientHmacKey: HMAC,
      rateLimits: { global: { max: 0, windowMs: 1000 } }, // always over budget
      random: () => 0.5,
    });
    const { id } = await outpost.send({ idempotencyKey: "rl0", to: "x@y.com", subject: "s", text: "t" });
    const report = await outpost.tickSend();
    expect(report.outcomes[0]!.kind).toBe("rate_limited");
    expect((await outpost.get(id)).state).toBe("queued");
    expect(provider.sent.length).toBe(0);
  });

  it("fails a message whose provider is not registered", async () => {
    const outpost = createOutpost(base());
    const { id } = await outpost.send({ idempotencyKey: "ghostp", to: "x@y.com", subject: "s", text: "t", provider: "ghost" });
    await outpost.tickSend();
    expect((await outpost.get(id)).state).toBe("failed");
    expect((await outpost.get(id)).lastError).toMatch(/No provider registered/);
  });

  it("skips a message no longer in `sending`", async () => {
    const clock = new FakeClock();
    const repos = inMemoryRepositories(clock);
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({ repositories: repos, providers: [provider], recipientHmacKey: HMAC, clock });
    const { id } = await outpost.send({ idempotencyKey: "skip", to: "x@y.com", subject: "s", text: "t" });
    // Message is in `queued`, not `sending`: dispatch must skip it.
    const dispatch = new DispatchMessage(outpost.deps);
    const msg = repos.outbox.messages.get(id)!;
    const outcome = await dispatch.execute(msg);
    expect(outcome.kind).toBe("skipped");
  });

  it("reports an unexpected lookup failure and leaves the claimed row sending", async () => {
    const repos = inMemoryRepositories();
    const outpost = createOutpost({ repositories: repos, providers: [new FakeEmailProvider()], recipientHmacKey: HMAC });
    const { id } = await outpost.send({ idempotencyKey: "odd", to: "x@y.com", subject: "s", text: "t" });
    const find = repos.outbox.findById.bind(repos.outbox);
    repos.outbox.findById = async (messageId) => {
      if (messageId === id) throw "lookup failed";
      return find(messageId);
    };
    const report = await outpost.tickSend();
    expect(report.outcomes[0]).toMatchObject({ kind: "failed", reason: "unexpected error" });
    repos.outbox.findById = find;
    expect((await outpost.get(id)).state).toBe("sending");
  });

  it("records a provider failure that is not an Error", async () => {
    class NumericFailure extends FakeEmailProvider {
      override async send(_msg: DispatchableMessage): Promise<ProviderReceipt> {
        throw 42;
      }
    }
    class ShapelessFailure extends FakeEmailProvider {
      override async send(_msg: DispatchableMessage): Promise<ProviderReceipt> {
        throw { message: 7 };
      }
    }
    const numeric = createOutpost({ ...base(), providers: [new NumericFailure()] });
    const first = await numeric.send({ idempotencyKey: "num", to: "x@y.com", subject: "s", text: "t" });
    await numeric.tickSend();
    expect((await numeric.get(first.id)).lastError).toBe("42");
    const shapeless = createOutpost({ ...base(), providers: [new ShapelessFailure()] });
    const second = await shapeless.send({ idempotencyKey: "shape", to: "x@y.com", subject: "s", text: "t" });
    await shapeless.tickSend();
    expect((await shapeless.get(second.id)).lastError).toBe("[object Object]");
  });
});

describe("enqueue branches", () => {
  it("throws when a template is used without a renderer", async () => {
    const outpost = createOutpost(base());
    await expect(
      outpost.send({ idempotencyKey: "tpl", to: "x@y.com", template: { id: "t", vars: {} } }),
    ).rejects.toThrow(/no TemplateRenderer/i);
  });

  it("throws when neither template nor subject is provided", async () => {
    const outpost = createOutpost(base());
    await expect(outpost.send({ idempotencyKey: "ns", to: "x@y.com", text: "t" } as any)).rejects.toThrow(/template.*or.*subject/i);
  });

  it("rejects an empty idempotency key", async () => {
    const outpost = createOutpost(base());
    await expect(outpost.send({ idempotencyKey: "  ", to: "x@y.com", subject: "s", text: "t" })).rejects.toThrow(/idempotencyKey/);
  });
});

describe("ConsoleLogger branches", () => {
  it("filters below the min level and routes warn/error", () => {
    const debugSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logger = new ConsoleLogger("info");
    logger.log("debug", "suppressed"); // below min → not logged
    logger.log("info", "hi", { a: 1 });
    logger.log("warn", "careful");
    logger.log("error", "boom");
    expect(debugSpy).toHaveBeenCalledTimes(1); // only the info line
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledTimes(1);
    debugSpy.mockRestore();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });
});

describe("smtp error classification", () => {
  it("classifies a connection refusal as transient", async () => {
    const provider = new SmtpEmailProvider({ host: "127.0.0.1", port: 1, from: "f@x.com" });
    await expect(
      provider.send({ id: "m", to: "a@b.com", subject: "s", body: { text: "t" }, headers: {}, metadata: {} }),
    ).rejects.toMatchObject({ errorClass: "transient" });
  });

  it("maps SMTP response codes and unrecognized transport codes", async () => {
    const message = { id: "m", to: "a@b.com", subject: "s", body: { text: "t" }, headers: {}, metadata: {} };
    async function rejected(err: unknown) {
      const provider = new SmtpEmailProvider({ host: "127.0.0.1", port: 1025, from: "f@x.com" });
      (provider as unknown as { transporter: { sendMail: () => Promise<never> } }).transporter = {
        sendMail: async () => {
          throw err;
        },
      };
      return provider.send(message);
    }
    await expect(rejected({ responseCode: 550, message: "no such user" })).rejects.toMatchObject({
      errorClass: "permanent",
      providerCode: "550",
    });
    await expect(rejected({ responseCode: 450, message: "greylist" })).rejects.toMatchObject({
      errorClass: "transient",
      providerCode: "450",
    });
    await expect(rejected({ responseCode: 550 })).rejects.toMatchObject({
      errorClass: "permanent",
      message: "SMTP send failed",
    });
    await expect(rejected({ code: "ETIMEDOUT", message: "timeout" })).rejects.toMatchObject({
      errorClass: "transient",
      providerCode: "ETIMEDOUT",
    });
    await expect(rejected({ code: "ENOTFOUND", message: "dns" })).rejects.toMatchObject({
      errorClass: "transient",
      providerCode: "ENOTFOUND",
    });
  });
});

describe("resend acceptance", () => {
  it("retries when Resend accepts a send and omits the message id", async () => {
    const provider = new ResendEmailProvider({ apiKey: "k", from: "a@b.com", baseUrl: "https://resend.example" });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(
        provider.send({ id: "m", to: "a@b.com", subject: "s", body: { text: "t" }, headers: {}, metadata: {} }),
      ).rejects.toMatchObject({ errorClass: "transient", message: "Resend accepted but returned no id" });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("admin config resolution", () => {
  it("serves a fresh cache, a stored override, and a secret from the environment", async () => {
    const repo = new InMemoryConfigOverrideRepository();
    const service = createConfigOverrideService({
      envConfig: { database: { url: "postgres://local" } },
      configOverrideRepository: repo,
      configCacheTtlSeconds: 60,
    });
    expect(await service.resolveValue("not-a-key")).toBeUndefined();
    expect(await service.resolveValue("database.url")).toBe("postgres://local");
    expect(await service.resolveValue("sendBatchSize")).toBe(50);
    await service.setOverride("encryption.mode", "symmetric", "admin");
    expect(await service.resolveValue("encryption.mode")).toBe("symmetric");
    const first = await service.listAllKeys();
    const second = await service.listAllKeys();
    expect(second.find((row) => row.key === "encryption.mode")).toMatchObject({
      source: "admin",
      value: "symmetric",
    });
    expect(first.find((row) => row.key === "database.url")?.value).toBe("po••••al");
  });
});

describe("hybrid open edges", () => {
  it("opens plaintext, refuses a bound envelope without context, and rejects a partial seal", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const seal = new HybridSealEncryptor(publicKey, "k1");
    const open = new HybridOpenEncryptor(privateKey, "k1");
    const bound = await seal.seal("hello", { messageId: "m1", column: "body" });
    expect(await open.open(bound, { messageId: "m1", column: "body" })).toBe("hello");
    expect(await open.open({ alg: "plain", ciphertext: Buffer.from("hi").toString("base64") })).toBe("hi");
    await expect(open.open(bound)).rejects.toThrow(/bound to a message/);
    await expect(open.open({ alg: "hybrid-rsa-aes-256-gcm", ciphertext: "YQ==" })).rejects.toThrow(/wrappedKey/);
    const aes = new AesGcmEncryptor(Buffer.alloc(32, 3));
    await expect(aes.open({ alg: "aes-256-gcm", ciphertext: "YQ==", tag: "YQ==" })).rejects.toThrow(/missing iv/);
  });
});

describe("send worker loop", () => {
  it("logs a tick that throws a non-Error and stops the timer", async () => {
    const repos = inMemoryRepositories();
    const lines: string[] = [];
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC,
      logger: { log: (level, message) => { lines.push(`${level}:${message}`); } },
    });
    let claims = 0;
    repos.outbox.claimBatchForSending = async () => {
      claims += 1;
      throw "db down";
    };
    const worker = new SendWorker(outpost.deps, { intervalMs: 30, batchSize: 1, concurrency: 1 });
    worker.stop();
    worker.start();
    worker.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    worker.stop();
    expect(claims).toBeGreaterThan(0);
    expect(lines).toContain("error:send worker tick failed");
  });
});
