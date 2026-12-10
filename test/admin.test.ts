import { describe, it, expect, beforeEach } from "vitest";
import { createOutpost } from "../src/create-outpost.js";
import { FakeEmailProvider } from "../src/adapters/providers/fake.js";
import {
  inMemoryRepositories,
  InMemoryConfigOverrideRepository,
} from "../src/testing/index.js";
import { createOutpostAdmin } from "../src/admin/create-outpost-admin.js";
import { createConfigOverrideService } from "../src/modules/admin/services/config-override-service.js";
import { getConfigKeyMeta, maskSecretValue } from "../src/modules/admin/lib/config-keys.js";

describe("Outpost admin", () => {
  const repos = inMemoryRepositories();
  const outpost = createOutpost({
    repositories: repos,
    providers: [new FakeEmailProvider()],
    recipientHmacKey: "test-key-at-least-16-bytes-long",
  });

  const configRepo = new InMemoryConfigOverrideRepository();

  function makeAdmin(repo = configRepo) {
    return createOutpostAdmin({
      outpost,
      configOverrideRepository: repo,
      requireAdmin: async () => ({ actor: "admin:test" }),
      env: {
        DATABASE_URL: "postgres://localhost/outpost",
        OUTPOST_HMAC_KEY: "env-hmac-key-value-here",
      },
    });
  }

  let admin = makeAdmin();

  beforeEach(() => {
    admin = makeAdmin(new InMemoryConfigOverrideRepository());
  });

  it("config priority: admin > env > default", async () => {
    const service = createConfigOverrideService({
      envConfig: { sendBatchSize: 25 },
      configOverrideRepository: configRepo,
    });

    let keys = await service.listAllKeys();
    const batch = keys.find((k) => k.key === "sendBatchSize");
    expect(batch?.source).toBe("env");
    expect(batch?.value).toBe(25);

    await service.setOverride("sendBatchSize", 99, "admin:test");
    keys = await service.listAllKeys();
    expect(keys.find((k) => k.key === "sendBatchSize")).toMatchObject({
      source: "admin",
      value: 99,
    });

    await service.deleteOverride("sendBatchSize");
    keys = await service.listAllKeys();
    expect(keys.find((k) => k.key === "sendBatchSize")?.source).toBe("env");
  });

  it("masks secret env values in config list", async () => {
    const service = createConfigOverrideService({
      envConfig: { recipientHmacKey: "super-secret-hmac-key-value" },
      configOverrideRepository: configRepo,
    });
    const keys = await service.listAllKeys();
    const hmac = keys.find((k) => k.key === "recipientHmacKey");
    expect(hmac?.source).toBe("env");
    expect(hmac?.value).toBe("su••••ue");
  });

  it("refuses to store a secret key and ignores an existing secret row", async () => {
    const repo = new InMemoryConfigOverrideRepository();
    await repo.set("recipientHmacKey", "stored-secret-value", "admin:old");
    const service = createConfigOverrideService({
      envConfig: { recipientHmacKey: "super-secret-hmac-key-value" },
      configOverrideRepository: repo,
    });

    await expect(service.setOverride("recipientHmacKey", "new-secret", "admin:test")).rejects.toThrow(
      /is secret and is not overridable/,
    );
    const stored = await repo.get("recipientHmacKey");
    expect(stored?.value).toBe("stored-secret-value");

    const listed = (await service.listAllKeys()).find((k) => k.key === "recipientHmacKey");
    expect(listed).toMatchObject({ source: "admin", value: "st••••ue" });
    await expect(service.resolveValue("recipientHmacKey")).resolves.toBe("super-secret-hmac-key-value");
    await expect(service.resolveValue("providers.resend.apiKey")).resolves.toBeUndefined();

    await service.setOverride("sendBatchSize", 7, "admin:test");
    await expect(service.resolveValue("sendBatchSize")).resolves.toBe(7);
  });

  it("a stored sendBatchSize does not change a worker built without that option", async () => {
    const repo = new InMemoryConfigOverrideRepository();
    await repo.set("sendBatchSize", 1, "admin:test");
    const local = createOutpost({
      repositories: inMemoryRepositories(),
      providers: [new FakeEmailProvider()],
      recipientHmacKey: "test-key-at-least-16-bytes-long",
    });
    await local.send({
      idempotencyKey: "batch-unaffected-a",
      to: "a@example.com",
      subject: "A",
      html: "<p>a</p>",
    });
    await local.send({
      idempotencyKey: "batch-unaffected-b",
      to: "b@example.com",
      subject: "B",
      html: "<p>b</p>",
    });
    const result = await local.tickSend();
    expect(result.claimed).toBe(2);
    expect(await repo.get("sendBatchSize")).toMatchObject({ value: 1 });
  });

  it("admin queue GET returns queued messages", async () => {
    await outpost.send({
      idempotencyKey: "admin-queue-test-1",
      to: "user@example.com",
      subject: "Hello",
      html: "<p>Hi</p>",
    });

    const res = await admin.routes.adminQueue.GET(new Request("http://localhost/admin/queue"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.queued.length).toBeGreaterThanOrEqual(1);
    expect(body.counts.queued).toBeGreaterThanOrEqual(1);
    expect(body.queued[0]).toHaveProperty("lastError");
  });

  it("admin audit GET returns events for a message", async () => {
    const sent = await outpost.send({
      idempotencyKey: "admin-audit-test-1",
      to: "audit@example.com",
      subject: "Audit me",
      html: "<p>Hi</p>",
    });

    const res = await admin.routes.adminAudit.GET(
      new Request(`http://localhost/admin/audit?messageId=${sent.id}`),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.messageId).toBe(sent.id);
    expect(body.events.some((e: { eventType: string }) => e.eventType === "enqueued")).toBe(true);
  });

  it("admin audit GET requires messageId", async () => {
    const res = await admin.routes.adminAudit.GET(new Request("http://localhost/admin/audit"));
    expect(res.status).toBe(400);
  });

  it("admin worker POST runs tickSend", async () => {
    await outpost.send({
      idempotencyKey: "admin-worker-test-1",
      to: "user2@example.com",
      subject: "Worker",
      html: "<p>Run</p>",
    });

    const res = await admin.routes.adminWorkerSend.POST(
      new Request("http://localhost/admin/worker/send", { method: "POST" }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.claimed).toBeGreaterThanOrEqual(1);
  });

  it("returns 404 when admin is disabled", async () => {
    const disabled = createOutpostAdmin({
      outpost,
      configOverrideRepository: new InMemoryConfigOverrideRepository(),
      requireAdmin: async () => ({ actor: "admin:test" }),
      admin: { enabled: false },
    });
    const res = await disabled.routes.adminConfig.GET(new Request("http://localhost/admin/config"));
    expect(res.status).toBe(404);
  });

  it("admin config GET/POST/DELETE round-trip", async () => {
    const getRes = await admin.routes.adminConfig.GET(
      new Request("http://localhost/admin/config"),
    );
    expect(getRes.status).toBe(200);
    const { keys } = await getRes.json();
    expect(keys.some((k: { key: string }) => k.key === "sendBatchSize")).toBe(true);

    const postRes = await admin.routes.adminConfig.POST(
      new Request("http://localhost/admin/config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "sendBatchSize", value: 42 }),
      }),
    );
    expect(postRes.status).toBe(200);

    const afterPost = await admin.routes.adminConfig.GET(
      new Request("http://localhost/admin/config"),
    );
    const afterBody = await afterPost.json();
    expect(afterBody.keys.find((k: { key: string }) => k.key === "sendBatchSize")).toMatchObject({
      source: "admin",
      value: 42,
    });

    const delRes = await admin.routes.adminConfig.DELETE(
      new Request("http://localhost/admin/config", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "sendBatchSize" }),
      }),
    );
    expect(delRes.status).toBe(200);
  });

  it("admin config POST refuses a secret key and still deletes an old row", async () => {
    const repo = new InMemoryConfigOverrideRepository();
    await repo.set("encryption.symmetricKey", "already-stored-key-value", "admin:old");
    const gated = makeAdmin(repo);

    const postRes = await gated.routes.adminConfig.POST(
      new Request("http://localhost/admin/config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "encryption.symmetricKey", value: "replacement" }),
      }),
    );
    expect(postRes.status).toBe(422);
    const postBody = await postRes.json();
    expect(postBody.error).toBe(
      'Key "encryption.symmetricKey" is secret and is not overridable via admin panel',
    );
    expect((await repo.get("encryption.symmetricKey"))?.value).toBe("already-stored-key-value");

    const delRes = await gated.routes.adminConfig.DELETE(
      new Request("http://localhost/admin/config", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "encryption.symmetricKey" }),
      }),
    );
    expect(delRes.status).toBe(200);
    expect(await repo.get("encryption.symmetricKey")).toBeNull();
  });

  it("keeps the admin config JSON errors when extra fields are present", async () => {
    const extra = await admin.routes.adminConfig.POST(
      new Request("http://localhost/admin/config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "sendBatchSize", value: 7, extra: true }),
      }),
    );
    expect(extra.status).toBe(200);
    const listed = await admin.routes.adminConfig.GET(new Request("http://localhost/admin/config"));
    const body = await listed.json();
    expect(body.keys.find((k: { key: string }) => k.key === "sendBatchSize")).toMatchObject({
      source: "admin",
      value: 7,
    });

    const missingValue = await admin.routes.adminConfig.POST(
      new Request("http://localhost/admin/config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "sendBatchSize" }),
      }),
    );
    expect(missingValue.status).toBe(400);
    expect(await missingValue.json()).toEqual({ error: "key and value required" });

    const missingKey = await admin.routes.adminConfig.DELETE(
      new Request("http://localhost/admin/config", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(missingKey.status).toBe(400);
    expect(await missingKey.json()).toEqual({ error: "key required" });
  });

  it("admin config POST rejects unknown keys", async () => {
    const res = await admin.routes.adminConfig.POST(
      new Request("http://localhost/admin/config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "not.a.real.key", value: 1 }),
      }),
    );
    expect(res.status).toBe(422);
  });

  it("admin observability GET returns snapshot", async () => {
    await admin.routes.adminWorkerSend.POST(
      new Request("http://localhost/admin/worker/send", { method: "POST" }),
    );
    const res = await admin.routes.adminObservability.GET(
      new Request("http://localhost/admin/observability"),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.countsByState).toBeDefined();
    expect(body.metrics.length).toBeGreaterThan(0);
    expect(body.lastWorkerRun).not.toBeNull();
  });

  it("masks short and empty secret values", () => {
    expect(maskSecretValue("")).toBe("—");
    expect(maskSecretValue("ab")).toBe("••••");
    expect(getConfigKeyMeta("missing")).toBeUndefined();
  });

  it("returns 403 when requireAdmin rejects", async () => {
    const { AdminForbiddenError } = await import("../src/modules/admin/lib/require-admin.js");
    const gated = createOutpostAdmin({
      outpost,
      configOverrideRepository: new InMemoryConfigOverrideRepository(),
      requireAdmin: async () => {
        throw new AdminForbiddenError();
      },
    });
    const res = await gated.routes.adminQueue.GET(new Request("http://localhost/admin/queue"));
    expect(res.status).toBe(403);
  });

  it("maps disabled, forbidden, and unexpected failures on each admin route", async () => {
    const { AdminForbiddenError } = await import("../src/modules/admin/lib/require-admin.js");
    const calls = [
      (routes: ReturnType<typeof createOutpostAdmin>["routes"], request: Request) =>
        routes.adminQueue.GET(request),
      (routes: ReturnType<typeof createOutpostAdmin>["routes"], request: Request) =>
        routes.adminWorkerSend.POST(request),
      (routes: ReturnType<typeof createOutpostAdmin>["routes"], request: Request) =>
        routes.adminConfig.GET(request),
      (routes: ReturnType<typeof createOutpostAdmin>["routes"], request: Request) =>
        routes.adminConfig.POST(request),
      (routes: ReturnType<typeof createOutpostAdmin>["routes"], request: Request) =>
        routes.adminConfig.DELETE(request),
      (routes: ReturnType<typeof createOutpostAdmin>["routes"], request: Request) =>
        routes.adminObservability.GET(request),
      (routes: ReturnType<typeof createOutpostAdmin>["routes"], request: Request) =>
        routes.adminAudit.GET(request),
    ];
    const disabled = createOutpostAdmin({
      outpost,
      configOverrideRepository: new InMemoryConfigOverrideRepository(),
      requireAdmin: async () => ({ actor: "admin:test" }),
      admin: { enabled: false },
    });
    for (const call of calls) {
      const res = await call(disabled.routes, new Request("http://localhost/admin"));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }

    const forbidden = createOutpostAdmin({
      outpost,
      configOverrideRepository: new InMemoryConfigOverrideRepository(),
      requireAdmin: async () => {
        throw new AdminForbiddenError("no");
      },
    });
    for (const call of calls) {
      const res = await call(forbidden.routes, new Request("http://localhost/admin"));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden", message: "no" });
    }

    const broken = createOutpostAdmin({
      outpost,
      configOverrideRepository: new InMemoryConfigOverrideRepository(),
      requireAdmin: async () => {
        throw new Error("store down");
      },
    });
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args[0]);
    };
    try {
      for (const call of calls) {
        const res = await call(broken.routes, new Request("http://localhost/admin"));
        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({ error: "internal_error" });
      }
    } finally {
      console.error = original;
    }
    expect(errors).toEqual([
      "GET /api/outpost/admin/queue",
      "POST /api/outpost/admin/worker/send",
      "GET /api/outpost/admin/config",
      "POST /api/outpost/admin/config",
      "DELETE /api/outpost/admin/config",
      "GET /api/outpost/admin/observability",
      "GET /api/outpost/admin/audit",
    ]);
  });
});
