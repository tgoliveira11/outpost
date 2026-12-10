/**
 * Opt-in ML-KEM-768 at rest. Criteria live in docs/post-quantum-encryption-plan.md.
 *
 * Constructors: `MlKem768SealEncryptor(encapsulationKey, activeKeyId, kem?)`
 * and `MlKem768OpenEncryptor(decapsulationKeys, kem?)`. `createOutpost` does
 * not receive `kem`. Migration uses `listSealsForMigration` and
 * `replaceSealsIfUnchanged(id, next, expect)`.
 *
 * `OUTPOST_REQUIRE_ML_KEM=1` fails this file when `crypto.encapsulate` or
 * `crypto.decapsulate` is missing. Otherwise those cases are skipped.
 */
import {
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import * as nodeCrypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createOutpost,
  type EncryptionOptions,
  type Encryptor,
  type Logger,
  type MigrateSealsInput,
  type MigrateSealsPage,
  type Sealed,
} from "../src/index.js";
import { AesGcmEncryptor, HybridOpenEncryptor, HybridSealEncryptor, NoopEncryptor } from "../src/adapters/crypto/encryptors.js";
import { LegacyAlgorithmOpenEncryptor } from "../src/adapters/crypto/legacy-algorithm-open.js";
import {
  MlKem768OpenEncryptor,
  MlKem768SealEncryptor,
  type MlKem768Kem,
} from "../src/adapters/crypto/ml-kem-encryptor.js";
import { createConfigOverrideService } from "../src/modules/admin/services/config-override-service.js";
import { getConfigKeyMeta } from "../src/modules/admin/lib/config-keys.js";
import { FakeClock, FakeEmailProvider, InMemoryConfigOverrideRepository, inMemoryRepositories } from "../src/testing/index.js";

const SUITE = "ml-kem-768-hkdf-sha256-aes-256-gcm";
const HMAC_KEY = "test-key-at-least-16-bytes-long-aaaa";
const FIXTURE_TO = "pq-fixture@example.com";
const FIXTURE_BODY = "pq-fixture-body";
const ACTIVE = "active:primary";
const RETIRED = "retired:previous";

const nativeMlKem =
  typeof (nodeCrypto as { encapsulate?: unknown }).encapsulate === "function" &&
  typeof (nodeCrypto as { decapsulate?: unknown }).decapsulate === "function";

if (process.env.OUTPOST_REQUIRE_ML_KEM === "1" && !nativeMlKem) {
  throw new Error("OUTPOST_REQUIRE_ML_KEM=1 but ML-KEM encapsulate/decapsulate is missing");
}

function segments(parts: readonly string[]): Buffer {
  return Buffer.concat(
    parts.map((part) => {
      const body = Buffer.from(part, "utf8");
      const prefix = Buffer.alloc(2);
      prefix.writeUInt16BE(body.length);
      return Buffer.concat([prefix, body]);
    }),
  );
}

function structuralKey(type: "public" | "private"): KeyObject {
  return { type, asymmetricKeyType: "ml-kem-768" } as KeyObject;
}

function recordingKem(): MlKem768Kem & {
  sharedByCiphertext: Map<string, Buffer>;
  opened: KeyObject[];
} {
  const sharedByCiphertext = new Map<string, Buffer>();
  const opened: KeyObject[] = [];
  return {
    sharedByCiphertext,
    opened,
    encapsulate() {
      const sharedKey = randomBytes(32);
      const ciphertext = randomBytes(1088);
      sharedByCiphertext.set(ciphertext.toString("base64"), sharedKey);
      return { sharedKey, ciphertext };
    },
    decapsulate(key, ciphertext) {
      opened.push(key);
      return sharedByCiphertext.get(Buffer.from(ciphertext).toString("base64")) ?? randomBytes(32);
    },
  };
}

function pair(kem: MlKem768Kem = recordingKem()) {
  const publicKey = structuralKey("public");
  const privateKey = structuralKey("private");
  const seal = new MlKem768SealEncryptor(publicKey, ACTIVE, kem);
  const open = new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey }], kem);
  return { publicKey, privateKey, seal, open, kem };
}

function exactError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function rejectsExact(run: () => Promise<unknown> | unknown, message: string) {
  try {
    await run();
  } catch (error) {
    expect(exactError(error)).toBe(message);
    return;
  }
  throw new Error(`expected rejection ${message}`);
}

function asPq(sealed: Sealed): Sealed & { pqVersion?: number; kemCiphertext?: string } {
  return sealed;
}

function mlKemEncryption(options: {
  activeKeyId: string;
  encapsulationKey: unknown;
  decapsulationKeys?: readonly { keyId: string; privateKey: unknown }[];
}): EncryptionOptions {
  return { mode: "ml-kem-768", ...options } as EncryptionOptions;
}

function decodeLength(value: string | undefined, bytes: number): Buffer {
  expect(value).toBeTruthy();
  const decoded = Buffer.from(value!, "base64");
  expect(decoded.toString("base64")).toBe(value);
  expect(decoded).toHaveLength(bytes);
  return decoded;
}

function wire(options?: {
  seal: Encryptor;
  open: Encryptor;
  maxAttempts?: number;
  logger?: Logger;
  repos?: ReturnType<typeof inMemoryRepositories>;
  clock?: FakeClock;
}) {
  const clock = options?.clock ?? new FakeClock(new Date("2026-06-01T00:00:00.000Z"));
  const repos = options?.repos ?? inMemoryRepositories(clock);
  const provider = new FakeEmailProvider();
  const outpost = createOutpost({
    repositories: repos,
    providers: [provider],
    recipientHmacKey: HMAC_KEY,
    clock,
    random: () => 0,
    retry: { maxAttempts: options?.maxAttempts ?? 3, baseDelayMs: 1000, maxDelayMs: 1000 },
    retention: {
      operationalTtlDays: 1,
      webhookWindowHours: 1,
      redactOnPurge: true,
      batchSize: 100,
      auditTtlDays: 365,
    },
    ...(options?.logger ? { logger: options.logger } : {}),
    ...(options ? { encryption: { sealEncryptor: options.seal, openEncryptor: options.open } } : {}),
  });
  return { outpost, provider, repos, clock };
}

function capturingLogger(): Logger & { entries: { message: string; fields?: Record<string, unknown> }[] } {
  const entries: { message: string; fields?: Record<string, unknown> }[] = [];
  return {
    entries,
    log(_level, message, fields) {
      entries.push({ message, fields });
    },
  };
}

function migrate(outpost: ReturnType<typeof createOutpost>, input: MigrateSealsInput): Promise<MigrateSealsPage> {
  return outpost.migrateSeals(input);
}

describe("post-quantum runtime gate", () => {
  it("keeps the default and none mode as recoverable base64", async () => {
    const plain = wire();
    const omitted = createOutpost({
      repositories: plain.repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      clock: plain.clock,
    });
    const { id } = await omitted.send({
      idempotencyKey: "plain-default",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    const row = (await plain.repos.outbox.findById(id))!;
    expect(row.bodySealed.alg).toBe("plain");
    expect(Buffer.from(row.bodySealed.ciphertext, "base64").toString("utf8")).toContain(FIXTURE_BODY);
    expect(row.recipientSealed.alg).toBe("plain");
    await omitted.tickSend();
    expect((await omitted.get(id)).state).toBe("sent");
  });

  it("rejects ml-kem-768 before insert and does not accept an injected kem", async () => {
    const repos = inMemoryRepositories();
    const kem = recordingKem();
    const encryption = {
      mode: "ml-kem-768",
      activeKeyId: "",
      encapsulationKey: structuralKey("public"),
      kem,
    } as EncryptionOptions;
    await rejectsExact(
      () =>
        createOutpost({
          repositories: repos,
          providers: [new FakeEmailProvider()],
          recipientHmacKey: HMAC_KEY,
          encryption,
        }),
      nativeMlKem ? "ml-kem-768 active key id is required" : "ml-kem-768 is not available in this runtime",
    );
    expect(repos.outbox.messages.size).toBe(0);
    expect(kem.opened).toHaveLength(0);
    expect(kem.sharedByCiphertext.size).toBe(0);
  });

  it("rejects a post-quantum mode combined with a custom encryptor pair", async () => {
    const { seal, open } = pair();
    const repos = inMemoryRepositories();
    await rejectsExact(
      () =>
        createOutpost({
          repositories: repos,
          providers: [new FakeEmailProvider()],
          recipientHmacKey: HMAC_KEY,
          encryption: {
            mode: "ml-kem-768",
            activeKeyId: ACTIVE,
            encapsulationKey: structuralKey("public"),
            sealEncryptor: seal,
            openEncryptor: open,
          } as EncryptionOptions,
        }),
      "ml-kem-768 mode cannot include a custom encryptor pair",
    );
    expect(repos.outbox.messages.size).toBe(0);
  });

  it("does not let an admin encryption override select the mode", async () => {
    expect(getConfigKeyMeta("encryption.mode")?.defaultValue).toBe("none");
    const repo = new InMemoryConfigOverrideRepository();
    const service = createConfigOverrideService({ envConfig: {}, configOverrideRepository: repo });
    await expect(service.setOverride("encryption.symmetricKey", "new-secret", "admin:test")).rejects.toThrow(
      /is secret and is not overridable/,
    );
    expect(await repo.get("encryption.symmetricKey")).toBeNull();
    await service.setOverride("encryption.mode", "ml-kem-768", "admin:test");
    expect((await repo.get("encryption.mode"))?.value).toBe("ml-kem-768");

    const repos = inMemoryRepositories();
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
    });
    const { id } = await outpost.send({
      idempotencyKey: "ignore-override",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    expect((await repos.outbox.findById(id))!.bodySealed.alg).toBe("plain");
  });
});

describe("post-quantum envelope with an injected kem", () => {
  it("seals only with the public key and opens only with the named private key", async () => {
    const kem = recordingKem();
    const first = pair(kem);
    const context = { messageId: "msg-1", column: "body" as const };
    const sealedForSealOnly = await first.seal.seal(FIXTURE_BODY, context);
    await rejectsExact(() => first.seal.open(sealedForSealOnly, context), "ml-kem-768 seal encryptor cannot open");
    expect(kem.opened).toHaveLength(0);
    await rejectsExact(() => first.open.seal(FIXTURE_BODY, context), "ml-kem-768 open encryptor cannot seal");

    const left = await first.seal.seal(FIXTURE_BODY, context);
    const right = await first.seal.seal(FIXTURE_BODY, context);
    expect(left.alg).toBe(SUITE);
    expect(asPq(left).pqVersion).toBe(1);
    expect(left.bound).toBe(true);
    expect(left.keyId).toBe(ACTIVE);
    expect(left.ciphertext).not.toBe(right.ciphertext);
    expect(left.iv).not.toBe(right.iv);
    expect(asPq(left).kemCiphertext).not.toBe(asPq(right).kemCiphertext);
    decodeLength(left.iv, 12);
    decodeLength(left.tag, 16);
    decodeLength(asPq(left).kemCiphertext, 1088);
    expect(JSON.stringify(left)).not.toContain(FIXTURE_BODY);
    expect(await first.open.open(left, context)).toBe(FIXTURE_BODY);

    const retiredPrivate = structuralKey("private");
    const retiredKem = recordingKem();
    const retiredSeal = new MlKem768SealEncryptor(structuralKey("public"), RETIRED, retiredKem);
    const old = await retiredSeal.seal("retired-body", context);
    const ring = new MlKem768OpenEncryptor(
      [
        { keyId: RETIRED, privateKey: retiredPrivate },
        { keyId: ACTIVE, privateKey: first.privateKey },
      ],
      {
        encapsulate: () => {
          throw new Error("opener encapsulated");
        },
        decapsulate(key, ciphertext) {
          if (key === retiredPrivate) return retiredKem.decapsulate(key, ciphertext);
          return kem.decapsulate(key, ciphertext);
        },
      },
    );
    // The retired seal used its own kem, so the ring must share that map.
    retiredKem.sharedByCiphertext.forEach((value, key) => kem.sharedByCiphertext.set(key, value));
    expect(await ring.open(old, context)).toBe("retired-body");
    expect(await ring.open(left, context)).toBe(FIXTURE_BODY);
    const before = kem.opened.length;
    await rejectsExact(
      () => ring.open({ ...left, keyId: "missing-key" }, context),
      "ml-kem-768 open failed",
    );
    expect(kem.opened).toHaveLength(before);
    await rejectsExact(() => ring.seal(FIXTURE_BODY, context), "ml-kem-768 open encryptor cannot seal");
  });

  it("derives AES-256 from HKDF-SHA-256 instead of the raw shared secret", async () => {
    const kem = recordingKem();
    const { seal } = pair(kem);
    const context = { messageId: "msg:with-colon", column: "recipient" as const };
    const sealed = await seal.seal(FIXTURE_TO, context);
    const shared = kem.sharedByCiphertext.get(asPq(sealed).kemCiphertext!)!;
    const info = segments(["hkdf", "1", SUITE, ACTIVE]);
    const aesKey = Buffer.from(hkdfSync("sha256", shared, Buffer.from("outpost/pq/hkdf/v1"), info, 32));
    const aad = segments(["aad", "1", SUITE, ACTIVE, context.messageId, context.column]);
    const decipher = createDecipheriv("aes-256-gcm", aesKey, Buffer.from(sealed.iv!, "base64"));
    decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(sealed.tag!, "base64"));
    const opened = Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]).toString("utf8");
    expect(opened).toBe(FIXTURE_TO);
    const wrong = createDecipheriv("aes-256-gcm", shared, Buffer.from(sealed.iv!, "base64"));
    wrong.setAAD(aad);
    wrong.setAuthTag(Buffer.from(sealed.tag!, "base64"));
    expect(() => {
      wrong.update(Buffer.from(sealed.ciphertext, "base64"));
      wrong.final();
    }).toThrow();
  });

  it("uses one fixed open error for tampering and context mismatch", async () => {
    const { seal, open } = pair();
    const context = { messageId: "msg-1", column: "body" as const };
    const sealed = await seal.seal(FIXTURE_BODY, context);
    const tampered: Sealed[] = [
      { ...sealed, pqVersion: 2 } as Sealed,
      { ...sealed, alg: "aes-256-gcm" },
      { ...sealed, keyId: undefined },
      { ...sealed, bound: false },
      { ...sealed, bound: undefined },
      { ...sealed, kemCiphertext: randomBytes(1088).toString("base64") } as Sealed,
      { ...sealed, iv: randomBytes(12).toString("base64") },
      { ...sealed, tag: randomBytes(16).toString("base64") },
      { ...sealed, ciphertext: randomBytes(decodeLength(sealed.ciphertext, Buffer.from(sealed.ciphertext, "base64").length).length).toString("base64") },
      { ...sealed, iv: `${sealed.iv!.startsWith("A") ? "B" : "A"}${sealed.iv!.slice(1)}` },
    ];
    for (const candidate of tampered) {
      await rejectsExact(() => open.open(candidate, context), "ml-kem-768 open failed");
    }
    await rejectsExact(() => open.open(sealed, { messageId: "other", column: "body" }), "ml-kem-768 open failed");
    await rejectsExact(() => open.open(sealed, { messageId: "msg-1", column: "recipient" }), "ml-kem-768 open failed");
    await rejectsExact(() => open.open(sealed), "ml-kem-768 open failed");
    await rejectsExact(() => seal.seal(FIXTURE_BODY), "ml-kem-768 seal failed");
    await rejectsExact(
      () => new MlKem768SealEncryptor(structuralKey("public"), "", recordingKem()),
      "ml-kem-768 active key id is required",
    );
    await rejectsExact(
      () => new MlKem768SealEncryptor(structuralKey("public"), " \t ", recordingKem()),
      "ml-kem-768 active key id is required",
    );
    await rejectsExact(
      () => new MlKem768SealEncryptor(undefined as never, ACTIVE, recordingKem()),
      "ml-kem-768 encapsulation key is required",
    );
    await rejectsExact(
      () => new MlKem768SealEncryptor(structuralKey("private"), ACTIVE, recordingKem()),
      "ml-kem-768 key was rejected",
    );
    const { privateKey: rsaPrivate } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const privatePem = rsaPrivate.export({ type: "pkcs8", format: "pem" }).toString();
    await rejectsExact(
      () => new MlKem768SealEncryptor(privatePem, ACTIVE, recordingKem()),
      "ml-kem-768 key was rejected",
    );
    expect(privatePem).toContain("PRIVATE KEY");
    await rejectsExact(
      () => new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey: structuralKey("public") }], recordingKem()),
      "ml-kem-768 key was rejected",
    );
    await rejectsExact(
      () =>
        new MlKem768OpenEncryptor(
          [
            { keyId: ACTIVE, privateKey: structuralKey("private") },
            { keyId: ACTIVE, privateKey: structuralKey("private") },
          ],
          recordingKem(),
        ),
      "ml-kem-768 key was rejected",
    );
    let rejected = false;
    try {
      new MlKem768SealEncryptor("not-a-key", ACTIVE, recordingKem());
    } catch (error) {
      rejected = true;
      expect(exactError(error)).toBe("ml-kem-768 key was rejected");
      expect(exactError(error)).not.toContain("not-a-key");
      expect(exactError(error)).not.toContain(FIXTURE_BODY);
    }
    expect(rejected).toBe(true);
  });

  it("binds an injected inbox envelope to the tenant and recipient", async () => {
    const { seal, open } = pair();
    const context = {
      messageId: "inbox-1",
      column: "inbox" as const,
      tenantId: "tenant-1",
      recipientRef: "user-1",
    };
    const sealed = await seal.seal("inbox notice", context);
    expect(sealed.bound).toBe(true);
    expect(JSON.stringify(sealed)).not.toContain("inbox notice");
    expect(await open.open(sealed, context)).toBe("inbox notice");
    await rejectsExact(
      () => open.open(sealed, { ...context, recipientRef: "user-2" }),
      "ml-kem-768 open failed",
    );
    await rejectsExact(
      () => open.open(sealed, { messageId: "inbox-1", column: "body" }),
      "ml-kem-768 open failed",
    );
    await rejectsExact(
      () => seal.seal("inbox notice", { messageId: "inbox-1", column: "inbox", tenantId: "tenant-1" }),
      "ml-kem-768 seal failed",
    );
    await rejectsExact(
      () => seal.seal("inbox notice", { messageId: "", column: "inbox", tenantId: "tenant-1", recipientRef: "user-1" }),
      "ml-kem-768 seal failed",
    );
  });

  it("rejects key material and kem failures without echoing the input", async () => {
    const kem = recordingKem();
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const publicDer = publicKey.export({ type: "spki", format: "der" }) as Buffer;
    const privateDer = privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
    const rejectedSeal = [
      () => new MlKem768SealEncryptor(Buffer.from("not-spki"), ACTIVE, kem),
      () => new MlKem768SealEncryptor({ der: publicDer, encoding: "pkcs8" }, ACTIVE, kem),
      () => new MlKem768SealEncryptor({ der: "nope" as unknown as Buffer, encoding: "spki" }, ACTIVE, kem),
      () => new MlKem768SealEncryptor({ encoding: "spki" } as never, ACTIVE, kem),
      () => new MlKem768SealEncryptor(publicPem, ACTIVE, kem),
      () => new MlKem768SealEncryptor(publicDer, ACTIVE, kem),
      () => new MlKem768SealEncryptor(7 as never, ACTIVE, kem),
      () => new MlKem768SealEncryptor({ type: "public" } as never, ACTIVE, kem),
    ];
    for (const attempt of rejectedSeal) {
      await rejectsExact(attempt, "ml-kem-768 key was rejected");
    }
    const rejectedOpen = [
      () => new MlKem768OpenEncryptor(undefined as never, kem),
      () => new MlKem768OpenEncryptor([undefined as never], kem),
      () => new MlKem768OpenEncryptor([{ keyId: " ", privateKey: structuralKey("private") }], kem),
      () => new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey: undefined as never }], kem),
      () => new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey: privatePem }], kem),
      () => new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey: privateDer }], kem),
      () => new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey: { der: privateDer, encoding: "spki" } }], kem),
      () => new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey: { der: "x" as unknown as Buffer, encoding: "pkcs8" } }], kem),
    ];
    for (const attempt of rejectedOpen) {
      await rejectsExact(attempt, "ml-kem-768 key was rejected");
    }
    expect(publicPem).not.toContain("ml-kem");

    const failing = recordingKem();
    failing.encapsulate = () => {
      throw new Error("kem down");
    };
    const failingSeal = new MlKem768SealEncryptor(structuralKey("public"), ACTIVE, failing);
    await rejectsExact(
      () => failingSeal.seal(FIXTURE_BODY, { messageId: "msg-1", column: "body" }),
      "ml-kem-768 seal failed",
    );
    const short = recordingKem();
    short.encapsulate = () => ({ sharedKey: randomBytes(16), ciphertext: randomBytes(1088) });
    await rejectsExact(
      () => new MlKem768SealEncryptor(structuralKey("public"), ACTIVE, short).seal(FIXTURE_BODY, { messageId: "msg-1", column: "body" }),
      "ml-kem-768 seal failed",
    );
    const shortCipher = recordingKem();
    shortCipher.encapsulate = () => ({ sharedKey: randomBytes(32), ciphertext: randomBytes(8) });
    await rejectsExact(
      () => new MlKem768SealEncryptor(structuralKey("public"), ACTIVE, shortCipher).seal(FIXTURE_BODY, { messageId: "msg-1", column: "body" }),
      "ml-kem-768 seal failed",
    );

    const { seal, open } = pair();
    const sealed = await seal.seal(FIXTURE_BODY, { messageId: "msg-1", column: "body" });
    const brokenOpen = new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey: structuralKey("private") }], {
      encapsulate: () => {
        throw new Error("unused");
      },
      decapsulate: () => {
        throw new Error("kem down");
      },
    });
    await rejectsExact(() => brokenOpen.open(sealed, { messageId: "msg-1", column: "body" }), "ml-kem-768 open failed");
    await rejectsExact(
      () => open.open({ ...sealed, iv: "not canonical base64!!!" }, { messageId: "msg-1", column: "body" }),
      "ml-kem-768 open failed",
    );
    await rejectsExact(
      () => open.open({ ...sealed, iv: randomBytes(4).toString("base64") }, { messageId: "msg-1", column: "body" }),
      "ml-kem-768 open failed",
    );
    await rejectsExact(
      () => open.open({ ...sealed, iv: undefined }, { messageId: "msg-1", column: "body" }),
      "ml-kem-768 open failed",
    );
    await rejectsExact(
      () => open.open({ ...sealed, keyId: "  " }, { messageId: "msg-1", column: "body" }),
      "ml-kem-768 open failed",
    );
    await rejectsExact(
      () => seal.seal(FIXTURE_BODY, { messageId: "msg-1", column: "inbox", tenantId: "", recipientRef: "user-1" }),
      "ml-kem-768 seal failed",
    );
    await rejectsExact(
      () => seal.seal(FIXTURE_BODY, { messageId: "msg-1", column: "subject" as "body" }),
      "ml-kem-768 seal failed",
    );

    expect(() =>
      createOutpost({
        repositories: inMemoryRepositories(),
        providers: [new FakeEmailProvider()],
        recipientHmacKey: HMAC_KEY,
        encryption: mlKemEncryption({
          activeKeyId: ACTIVE,
          encapsulationKey: null,
        }),
      }),
    ).toThrow(/ml-kem-768 encapsulation key is required/);
    expect(() =>
      createOutpost({
        repositories: inMemoryRepositories(),
        providers: [new FakeEmailProvider()],
        recipientHmacKey: HMAC_KEY,
        encryption: mlKemEncryption({
          activeKeyId: ACTIVE,
          encapsulationKey: structuralKey("public"),
          decapsulationKeys: [],
        }),
      }),
    ).toThrow(/ml-kem-768/);
    expect(() =>
      createOutpost({
        repositories: inMemoryRepositories(),
        providers: [new FakeEmailProvider()],
        recipientHmacKey: HMAC_KEY,
        encryption: mlKemEncryption({
          activeKeyId: " ",
          encapsulationKey: structuralKey("public"),
          decapsulationKeys: [{ keyId: ACTIVE, privateKey: structuralKey("private") }],
        }),
      }),
    ).toThrow(/ml-kem-768/);
  });
});

describe("legacy algorithm reader", () => {
  it("selects a reader per alg and does not let either family open the other", async () => {
    const aesKey = randomBytes(32);
    const aes = new AesGcmEncryptor(aesKey, "aes-1");
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const hybridSeal = new HybridSealEncryptor(publicPem, "rsa-1");
    const hybridOpen = new HybridOpenEncryptor(privatePem, "rsa-1");
    const plain = new NoopEncryptor();
    const reader = new LegacyAlgorithmOpenEncryptor({
      plain,
      "aes-256-gcm": aes,
      "hybrid-rsa-aes-256-gcm": hybridOpen,
    });
    const context = { messageId: "legacy-1", column: "body" as const };
    const plainSealed = await plain.seal(FIXTURE_BODY);
    const unbound = await aes.seal(FIXTURE_BODY);
    const hybrid = await hybridSeal.seal(FIXTURE_BODY, context);
    expect(await reader.open(plainSealed, context)).toBe(FIXTURE_BODY);
    expect(await reader.open(unbound, context)).toBe(FIXTURE_BODY);
    expect(await reader.open(hybrid, context)).toBe(FIXTURE_BODY);
    await rejectsExact(() => reader.seal(FIXTURE_BODY, context), "legacy algorithm opener cannot seal");

    const { open, seal } = pair();
    await rejectsExact(() => open.open(plainSealed, context), "ml-kem-768 open failed");
    await rejectsExact(() => open.open(unbound, context), "ml-kem-768 open failed");
    await rejectsExact(() => open.open(hybrid, context), "ml-kem-768 open failed");
    const pq = await seal.seal(FIXTURE_BODY, context);
    await expect(aes.open(pq, context)).rejects.toThrow();
    await expect(hybridOpen.open(pq, context)).rejects.toThrow();
    await rejectsExact(
      () =>
        new LegacyAlgorithmOpenEncryptor({
          plain,
          "aes-256-gcm": aes,
          "hybrid-rsa-aes-256-gcm": hybridOpen,
        }).open({ ...pq, alg: SUITE }, context),
      "sealed algorithm has no reader",
    );
  });
});

describe("post-quantum send and tick", () => {
  it("delivers the fixture without storing it, and a copied body does not open", async () => {
    const { seal, open } = pair();
    const { outpost, provider, repos } = wire({ seal, open });
    const first = await outpost.send({
      idempotencyKey: "pq-send-1",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
      metadata: { orderId: "pq-1" },
    });
    const again = await outpost.send({
      idempotencyKey: "pq-send-1",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    expect(again.id).toBe(first.id);
    const stored = (await repos.outbox.findById(first.id))!;
    expect(stored.bodySealed.alg).toBe(SUITE);
    expect(stored.recipientSealed.alg).toBe(SUITE);
    expect(stored.recipientSealed.keyId).toBe(ACTIVE);
    expect(JSON.stringify(stored.bodySealed)).not.toContain(FIXTURE_BODY);
    expect(JSON.stringify(stored.recipientSealed)).not.toContain(FIXTURE_TO);
    expect(stored.subject).toBe("Clear subject");
    expect(stored.metadata).toEqual({ orderId: "pq-1" });

    await outpost.tickSend();
    expect(provider.sent.map((entry) => entry.message.to)).toEqual([FIXTURE_TO]);
    expect(provider.sent[0]!.message.body.text).toBe(FIXTURE_BODY);
    const view = await outpost.get(first.id);
    expect(view.state).toBe("sent");
    expect(JSON.stringify(view)).not.toContain(FIXTURE_BODY);
    expect(JSON.stringify(view)).not.toContain(FIXTURE_TO);
    expect(JSON.stringify(await outpost.list())).not.toContain(FIXTURE_BODY);

    const copied = await outpost.send({
      idempotencyKey: "pq-send-2",
      to: "other@example.com",
      subject: "Other",
      text: "other-body",
    });
    const victim = (await repos.outbox.findById(copied.id))!;
    const stolen = structuredClone(stored.bodySealed);
    victim.bodySealed = stolen;
    repos.outbox.messages.set(victim.id, victim);
    const tick = await outpost.tickSend();
    expect(tick.outcomes.some((outcome) => outcome.kind === "sent" && outcome.providerMessageId !== provider.sent[0]?.providerMessageId)).toBe(false);
    expect(provider.sent).toHaveLength(1);
    const after = (await repos.outbox.findById(copied.id))!;
    expect(after.bodySealed).toEqual(stolen);
    expect(after.recipientSealed).toEqual(victim.recipientSealed);
    expect(after.state).toBe("queued");
    expect(after.lastError).toBe("ml-kem-768 open failed");
    const audit = await repos.audit.listForMessage(copied.id);
    expect(JSON.stringify(audit)).not.toContain(FIXTURE_BODY);
    expect(JSON.stringify(audit)).not.toContain("BEGIN");
  });

  it("checks the stored HMAC before open", async () => {
    const { seal, open } = pair();
    let opens = 0;
    const counting: Encryptor = {
      alg: open.alg,
      seal: (plaintext, context) => open.seal(plaintext, context),
      open: async (sealed, context) => {
        opens += 1;
        return open.open(sealed, context);
      },
    };
    const { outpost, provider } = wire({ seal, open: counting });
    await outpost.send({ idempotencyKey: "pq-suppress", to: FIXTURE_TO, subject: "Clear subject", text: FIXTURE_BODY });
    await outpost.suppress(FIXTURE_TO, "manual");
    const tick = await outpost.tickSend();
    expect(opens).toBe(0);
    expect(provider.sent).toHaveLength(0);
    expect(tick.outcomes).toContainEqual({ kind: "skipped", reason: "recipient suppressed" });
  });

  it("leaves both seals in place when open fails", async () => {
    const { seal, open } = pair();
    const queued = wire({ seal, open, maxAttempts: 3 });
    const { id } = await queued.outpost.send({
      idempotencyKey: "pq-requeue",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    const before = (await queued.repos.outbox.findById(id))!;
    before.bodySealed = await seal.seal("not-json", { messageId: id, column: "body" });
    queued.repos.outbox.messages.set(id, before);
    await queued.outpost.tickSend();
    const requeued = (await queued.repos.outbox.findById(id))!;
    expect(requeued.state).toBe("queued");
    expect(requeued.bodySealed).toEqual(before.bodySealed);
    expect(requeued.recipientSealed).toEqual(before.recipientSealed);
    expect(requeued.lastError).toBe("ml-kem-768 open failed");

    const dead = wire({ seal, open, maxAttempts: 1 });
    const legacy = await dead.repos.outbox.insert({
      id: "00000000-0000-4000-8000-0000000000aa",
      idempotencyKey: "legacy-under-pq",
      recipientHmac: "hmac",
      recipientSealed: { alg: "plain", ciphertext: Buffer.from(FIXTURE_TO).toString("base64") },
      bodySealed: { alg: "plain", ciphertext: Buffer.from(JSON.stringify({ text: FIXTURE_BODY })).toString("base64") },
      subject: "Clear subject",
      templateId: null,
      templateVersion: null,
      provider: "fake",
      metadata: { orderId: "pq-1" },
      state: "queued",
      scheduledFor: null,
      nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    await dead.outpost.tickSend();
    const failed = (await dead.repos.outbox.findById(legacy.id))!;
    expect(failed.state).toBe("failed");
    expect(failed.bodySealed.alg).toBe("plain");
    expect(failed.recipientSealed.alg).toBe("plain");
    expect(failed.lastError).toBe("Retries exhausted (1): ml-kem-768 open failed");
    expect(failed.lastError).not.toContain(FIXTURE_BODY);
  });

  it("still surfaces a legacy JSON parse error", async () => {
    const aes = new AesGcmEncryptor(randomBytes(32), "aes-1");
    const { outpost, repos } = wire({ seal: aes, open: aes, maxAttempts: 3 });
    const { id } = await outpost.send({
      idempotencyKey: "aes-parse",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    const row = (await repos.outbox.findById(id))!;
    row.bodySealed = await aes.seal("not-json", { messageId: id, column: "body" });
    repos.outbox.messages.set(id, row);
    await outpost.tickSend();
    const after = (await repos.outbox.findById(id))!;
    expect(after.lastError).not.toBe("ml-kem-768 open failed");
    expect(after.lastError ?? "").toMatch(/JSON|Unexpected|token|not-json/i);
  });

  it("redacts a terminal suite row and keeps the clear columns", async () => {
    const { seal, open } = pair();
    const { outpost, repos, clock } = wire({ seal, open });
    const { id } = await outpost.send({
      idempotencyKey: "pq-retain",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
      metadata: { orderId: "pq-1" },
    });
    await outpost.tickSend();
    const sent = await outpost.get(id);
    await outpost.webhook("fake", {
      headers: {},
      rawBody: JSON.stringify({
        type: "delivered",
        providerMessageId: sent.providerMessageId,
        recipient: FIXTURE_TO,
      }),
    });
    expect(repos.webhookEvents.events[0]).not.toHaveProperty("recipient");
    const hmac = (await repos.outbox.findById(id))!.recipientHmac;
    clock.advance(3 * 24 * 60 * 60 * 1000);
    await outpost.tickRetention();
    const row = (await repos.outbox.findById(id))!;
    expect(row.bodySealed).toEqual({ alg: "redacted", ciphertext: "" });
    expect(row.recipientSealed).toEqual({ alg: "redacted", ciphertext: "" });
    expect(row.recipientHmac).toBe(hmac);
    expect(row.subject).toBe("Clear subject");
    expect(row.metadata).toEqual({ orderId: "pq-1" });
    expect(JSON.stringify(row.bodySealed)).not.toContain("kemCiphertext");
  });
});

describe("migrateSeals", () => {
  async function readers() {
    const aesKey = randomBytes(32);
    const aes = new AesGcmEncryptor(aesKey, "aes-1");
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const hybridOpen = new HybridOpenEncryptor(privateKey.export({ type: "pkcs8", format: "pem" }).toString(), "rsa-1");
    const hybridSeal = new HybridSealEncryptor(publicKey.export({ type: "spki", format: "pem" }).toString(), "rsa-1");
    return {
      aes,
      hybridSeal,
      legacyOpeners: {
        plain: new NoopEncryptor(),
        "aes-256-gcm": aes,
        "hybrid-rsa-aes-256-gcm": hybridOpen,
      },
    };
  }

  it("reseals a page only after a round-trip and resumes by id", async () => {
    const kem = recordingKem();
    const { seal, open } = pair(kem);
    const logger = capturingLogger();
    const { outpost, repos } = wire({ seal, open, logger });
    const { aes, hybridSeal, legacyOpeners } = await readers();
    const plain = new NoopEncryptor();
    const context = (id: string, column: "recipient" | "body") => ({ messageId: id, column });
    const ids = {
      plain: "00000000-0000-4000-8000-000000000001",
      sending: "00000000-0000-4000-8000-000000000002",
      redacted: "00000000-0000-4000-8000-000000000003",
      current: "00000000-0000-4000-8000-000000000004",
      aes: "00000000-0000-4000-8000-000000000005",
      hybrid: "00000000-0000-4000-8000-000000000006",
      boom: "00000000-0000-4000-8000-000000000007",
    };
    async function insert(id: string, state: "queued" | "sending", recipient: Sealed, body: Sealed) {
      return repos.outbox.insert({
        id,
        idempotencyKey: id,
        recipientHmac: `hmac-${id}`,
        recipientSealed: recipient,
        bodySealed: body,
        subject: "Clear subject",
        templateId: null,
        templateVersion: null,
        provider: "fake",
        metadata: { orderId: id },
        state,
        scheduledFor: null,
        nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
      });
    }
    await insert(ids.plain, "queued", await plain.seal(FIXTURE_TO), await plain.seal(JSON.stringify({ text: FIXTURE_BODY })));
    const sendingBefore = await insert(
      ids.sending,
      "sending",
      await plain.seal(FIXTURE_TO),
      await plain.seal(JSON.stringify({ text: FIXTURE_BODY })),
    );
    const tombstone: Sealed = { alg: "redacted", ciphertext: "" };
    await insert(ids.redacted, "queued", tombstone, await plain.seal(JSON.stringify({ text: FIXTURE_BODY })));
    const currentRecipient = await seal.seal(FIXTURE_TO, context(ids.current, "recipient"));
    const currentBody = await seal.seal(JSON.stringify({ text: FIXTURE_BODY }), context(ids.current, "body"));
    const current = await insert(ids.current, "queued", currentRecipient, currentBody);
    const aesBefore = await insert(ids.aes, "queued", await aes.seal(FIXTURE_TO), await aes.seal(JSON.stringify({ text: FIXTURE_BODY })));
    await insert(
      ids.hybrid,
      "queued",
      await hybridSeal.seal(FIXTURE_TO, context(ids.hybrid, "recipient")),
      await hybridSeal.seal(JSON.stringify({ text: FIXTURE_BODY }), context(ids.hybrid, "body")),
    );
    const boomBody = await plain.seal("boom-migrate");
    const boom = await insert(ids.boom, "queued", await plain.seal(FIXTURE_TO), boomBody);
    const originalPlain = legacyOpeners.plain;
    legacyOpeners.plain = {
      alg: originalPlain.alg,
      seal: (plaintext, ctx) => originalPlain.seal(plaintext, ctx),
      open: async (sealed, ctx) => {
        const text = await originalPlain.open(sealed, ctx);
        if (text.includes("boom-migrate")) throw new Error(`boom ${FIXTURE_BODY}`);
        return text;
      },
    };

    const first = await migrate(outpost, { activeKeyId: ACTIVE, legacyOpeners, batchSize: 4 });
    expect(first.done).toBe(false);
    expect(first.lastId).toBe(ids.current);
    const second = await migrate(outpost, { activeKeyId: ACTIVE, legacyOpeners, afterId: first.lastId!, batchSize: 4 });
    expect(second.done).toBe(true);
    expect(first.migrated + second.migrated).toBe(3);
    expect(first.failed + second.failed).toBe(1);
    expect(first.conflicts + second.conflicts).toBe(0);
    expect(first.skippedSending + second.skippedSending).toBe(1);

    const migratedAes = (await repos.outbox.findById(ids.aes))!;
    expect(migratedAes.bodySealed.alg).toBe(SUITE);
    expect(migratedAes.bodySealed.bound).toBe(true);
    expect(migratedAes.bodySealed.keyId).toBe(ACTIVE);
    expect(migratedAes.recipientHmac).toBe(aesBefore.recipientHmac);
    expect(migratedAes.subject).toBe("Clear subject");
    expect(migratedAes.metadata).toEqual({ orderId: ids.aes });
    expect(migratedAes.state).toBe("queued");
    expect(await open.open(migratedAes.recipientSealed, context(ids.aes, "recipient"))).toBe(FIXTURE_TO);
    expect(JSON.parse(await open.open(migratedAes.bodySealed, context(ids.aes, "body")))).toEqual({ text: FIXTURE_BODY });

    expect((await repos.outbox.findById(ids.sending))!.bodySealed).toEqual(sendingBefore.bodySealed);
    expect((await repos.outbox.findById(ids.redacted))!.recipientSealed).toEqual(tombstone);
    const stillCurrent = (await repos.outbox.findById(ids.current))!;
    expect(stillCurrent.bodySealed).toEqual(currentBody);
    expect(stillCurrent.updatedAt.toISOString()).toBe(current.updatedAt.toISOString());
    const stillBoom = (await repos.outbox.findById(ids.boom))!;
    expect(stillBoom.bodySealed).toEqual(boom.bodySealed);

    const quiet = await migrate(outpost, { activeKeyId: ACTIVE, legacyOpeners, batchSize: 50 });
    expect(quiet.migrated).toBe(0);
    expect(quiet.failed).toBe(1);
    const logged = JSON.stringify(logger.entries);
    expect(logged).toContain(ids.aes);
    expect(logged).toContain(ACTIVE);
    expect(logged).not.toContain(FIXTURE_BODY);
    expect(logged).not.toContain(FIXTURE_TO);
    const audit = await repos.audit.listForMessage(ids.aes);
    expect(audit.some((event) => event.eventType === ("seal_migrated" as typeof event.eventType))).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(FIXTURE_BODY);
    expect(JSON.stringify(audit)).not.toContain(asPq(migratedAes.bodySealed).kemCiphertext!);
  });

  it("keeps the previous JSON when the compare-and-swap loses or the audit append throws", async () => {
    const { seal, open } = pair();
    const { outpost, repos } = wire({ seal, open });
    const plain = new NoopEncryptor();
    const id = "00000000-0000-4000-8000-000000000010";
    const inserted = await repos.outbox.insert({
      id,
      idempotencyKey: id,
      recipientHmac: "hmac-conflict",
      recipientSealed: await plain.seal(FIXTURE_TO),
      bodySealed: await plain.seal(JSON.stringify({ text: FIXTURE_BODY })),
      subject: "Clear subject",
      templateId: null,
      templateVersion: null,
      provider: "fake",
      metadata: {},
      state: "queued",
      scheduledFor: null,
      nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const port = repos.outbox as typeof repos.outbox & {
      replaceSealsIfUnchanged: (command: unknown) => Promise<boolean>;
    };
    port.replaceSealsIfUnchanged = async () => false;
    const legacyOpeners = {
      plain,
      "aes-256-gcm": new AesGcmEncryptor(randomBytes(32)),
      "hybrid-rsa-aes-256-gcm": new NoopEncryptor(),
    };
    const conflict = await migrate(outpost, { activeKeyId: ACTIVE, legacyOpeners });
    expect(conflict.conflicts).toBe(1);
    expect(conflict.migrated).toBe(0);
    expect((await repos.outbox.findById(id))!.bodySealed).toEqual(inserted.bodySealed);

    const logger = capturingLogger();
    const logged = wire({ seal, open, logger });
    const loggedPlain = new NoopEncryptor();
    await logged.repos.outbox.insert({
      id,
      idempotencyKey: `${id}-audit`,
      recipientHmac: "hmac-conflict",
      recipientSealed: await loggedPlain.seal(FIXTURE_TO),
      bodySealed: await loggedPlain.seal(JSON.stringify({ text: FIXTURE_BODY })),
      subject: "Clear subject",
      templateId: null,
      templateVersion: null,
      provider: "fake",
      metadata: {},
      state: "queued",
      scheduledFor: null,
      nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    logged.repos.audit.append = async () => {
      throw new Error(`audit down ${FIXTURE_BODY}`);
    };
    const audited = await migrate(logged.outpost, {
      activeKeyId: ACTIVE,
      legacyOpeners: {
        plain: loggedPlain,
        "aes-256-gcm": loggedPlain,
        "hybrid-rsa-aes-256-gcm": loggedPlain,
      },
    });
    expect(audited.migrated).toBe(1);
    expect(audited.auditFailed).toBe(1);
    expect(audited.failed).toBe(0);
    const row = (await logged.repos.outbox.findById(id))!;
    expect(row.bodySealed.alg).toBe(SUITE);
    expect(row.recipientHmac).toBe("hmac-conflict");
    expect(await open.open(row.recipientSealed, { messageId: id, column: "recipient" })).toBe(FIXTURE_TO);
    const lines = JSON.stringify(logger.entries);
    expect(lines).toContain("audit_failed");
    expect(lines).not.toContain(FIXTURE_BODY);
    expect(lines).not.toContain(FIXTURE_TO);
  });

  it("counts a current seal that does not authenticate as failed and does not write", async () => {
    const { seal, open } = pair();
    const { outpost, repos } = wire({ seal, open });
    let writes = 0;
    const original = repos.outbox.replaceSealsIfUnchanged.bind(repos.outbox);
    repos.outbox.replaceSealsIfUnchanged = async (id, next, expectSeal) => {
      writes += 1;
      return original(id, next, expectSeal);
    };
    const id = "00000000-0000-4000-8000-000000000011";
    const unreadable: Sealed = {
      alg: SUITE,
      pqVersion: 1,
      ciphertext: Buffer.from("not-authenticated").toString("base64"),
      iv: randomBytes(12).toString("base64"),
      tag: randomBytes(16).toString("base64"),
      kemCiphertext: randomBytes(1088).toString("base64"),
      keyId: ACTIVE,
      bound: true,
    };
    await repos.outbox.insert({
      id,
      idempotencyKey: id,
      recipientHmac: "hmac-unreadable",
      recipientSealed: unreadable,
      bodySealed: unreadable,
      subject: "Clear subject",
      templateId: null,
      templateVersion: null,
      provider: "fake",
      metadata: {},
      state: "queued",
      scheduledFor: null,
      nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const plain = new NoopEncryptor();
    const page = await migrate(outpost, {
      activeKeyId: ACTIVE,
      legacyOpeners: { plain, "aes-256-gcm": plain, "hybrid-rsa-aes-256-gcm": plain },
    });
    expect(page.failed).toBe(1);
    expect(page.migrated).toBe(0);
    expect(page.auditFailed).toBe(0);
    expect(page.conflicts).toBe(0);
    expect(writes).toBe(0);
    const stored = (await repos.outbox.findById(id))!;
    expect(stored.recipientSealed).toEqual(unreadable);
    expect(stored.bodySealed).toEqual(unreadable);
    expect(stored.recipientHmac).toBe("hmac-unreadable");
  });

  it("rejects a whitespace-only migration key id before reading", async () => {
    const { seal, open } = pair();
    const { outpost, repos } = wire({ seal, open });
    const plain = new NoopEncryptor();
    await rejectsExact(
      () =>
        migrate(outpost, {
          activeKeyId: "   ",
          legacyOpeners: { plain, "aes-256-gcm": plain, "hybrid-rsa-aes-256-gcm": plain },
        }),
      "ml-kem-768 active key id is required",
    );
    expect(repos.outbox.messages.size).toBe(0);
  });

  it("refuses migration when the outbox has no seal port and still sends", async () => {
    const inner = inMemoryRepositories().outbox;
    const repos = inMemoryRepositories();
    const bare = {
      insert: inner.insert.bind(inner),
      insertWithEnqueueAudit: inner.insertWithEnqueueAudit?.bind(inner),
      findById: inner.findById.bind(inner),
      findByIdempotencyKey: inner.findByIdempotencyKey.bind(inner),
      findByProviderMessageId: inner.findByProviderMessageId.bind(inner),
      list: inner.list.bind(inner),
      countByState: inner.countByState.bind(inner),
      claimBatchForSending: inner.claimBatchForSending.bind(inner),
      updateState: inner.updateState.bind(inner),
      updateStateWhileSending: inner.updateStateWhileSending?.bind(inner),
      claimTerminalForPurge: inner.claimTerminalForPurge.bind(inner),
      redactBatch: inner.redactBatch.bind(inner),
      deleteBatch: inner.deleteBatch.bind(inner),
      redactBatchIfEligible: inner.redactBatchIfEligible?.bind(inner),
      deleteBatchIfEligible: inner.deleteBatchIfEligible?.bind(inner),
    };
    repos.outbox = bare as typeof repos.outbox;
    const outpost = createOutpost({
      repositories: repos,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
    });
    await rejectsExact(
      () =>
        migrate(outpost, {
          activeKeyId: ACTIVE,
          legacyOpeners: {
            plain: new NoopEncryptor(),
            "aes-256-gcm": new NoopEncryptor(),
            "hybrid-rsa-aes-256-gcm": new NoopEncryptor(),
          },
        }),
      "seal migration is not supported by this outbox",
    );
    const { id } = await outpost.send({
      idempotencyKey: "still-sends",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    expect((await repos.outbox.findById(id))!.state).toBe("queued");
  });

  it("caps a page at 100 and defaults to 50", async () => {
    const { seal, open } = pair();
    const { outpost, repos } = wire({ seal, open });
    const plain = new NoopEncryptor();
    for (let index = 0; index < 101; index += 1) {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      await repos.outbox.insert({
        id,
        idempotencyKey: id,
        recipientHmac: id,
        recipientSealed: await plain.seal(FIXTURE_TO),
        bodySealed: await plain.seal(JSON.stringify({ text: FIXTURE_BODY })),
        subject: "Clear subject",
        templateId: null,
        templateVersion: null,
        provider: "fake",
        metadata: {},
        state: "queued",
        scheduledFor: null,
        nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
      });
    }
    const legacyOpeners = {
      plain,
      "aes-256-gcm": plain,
      "hybrid-rsa-aes-256-gcm": plain,
    };
    const capped = await migrate(outpost, { activeKeyId: ACTIVE, legacyOpeners, batchSize: 500 });
    expect(capped.migrated).toBe(100);
    expect(capped.done).toBe(false);
    const defaults = wire({ seal, open });
    for (let index = 0; index < 51; index += 1) {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      await defaults.repos.outbox.insert({
        id,
        idempotencyKey: id,
        recipientHmac: id,
        recipientSealed: await plain.seal("a@example.com"),
        bodySealed: await plain.seal(JSON.stringify({ text: "x" })),
        subject: "S",
        templateId: null,
        templateVersion: null,
        provider: "fake",
        metadata: {},
        state: "queued",
        scheduledFor: null,
        nextAttemptAt: new Date("2026-01-01T00:00:00.000Z"),
      });
    }
    const page = await migrate(defaults.outpost, { activeKeyId: ACTIVE, legacyOpeners });
    expect(page.migrated).toBe(50);
    expect(page.done).toBe(false);
  });
});

describe.skipIf(!nativeMlKem)("native ML-KEM-768", () => {
  function generated() {
    const generate = generateKeyPairSync as unknown as (type: string) => { publicKey: KeyObject; privateKey: KeyObject };
    return generate("ml-kem-768");
  }

  it("round-trips SPKI and PKCS#8 material through createOutpost", async () => {
    const { publicKey, privateKey } = generated();
    expect(publicKey.asymmetricKeyType).toBe("ml-kem-768");
    expect(privateKey.asymmetricKeyType).toBe("ml-kem-768");
    const encapsulationKey = publicKey.export({ type: "spki", format: "pem" }).toString();
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const der = {
      der: privateKey.export({ type: "pkcs8", format: "der" }) as Buffer,
      encoding: "pkcs8" as const,
    };
    expect(createPublicKey(encapsulationKey).asymmetricKeyType).toBe("ml-kem-768");
    expect(createPrivateKey(privatePem).asymmetricKeyType).toBe("ml-kem-768");
    const repos = inMemoryRepositories();
    const provider = new FakeEmailProvider();
    const outpost = createOutpost({
      repositories: repos,
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      encryption: mlKemEncryption({
        activeKeyId: ACTIVE,
        encapsulationKey,
        decapsulationKeys: [
          { keyId: ACTIVE, privateKey: privatePem },
          { keyId: RETIRED, privateKey: der },
        ],
      }),
    });
    const { id } = await outpost.send({
      idempotencyKey: "native-pq",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    const stored = (await repos.outbox.findById(id))!;
    expect(stored.bodySealed.alg).toBe(SUITE);
    expect(Buffer.from(asPq(stored.bodySealed).kemCiphertext!, "base64")).toHaveLength(1088);
    expect(JSON.stringify(stored.bodySealed)).not.toContain(FIXTURE_BODY);
    await outpost.tickSend();
    expect(provider.sent[0]!.message.body.text).toBe(FIXTURE_BODY);
    expect(provider.sent[0]!.message.to).toBe(FIXTURE_TO);

    const web = createOutpost({
      repositories: inMemoryRepositories(),
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      retry: { maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 1000 },
      encryption: mlKemEncryption({ activeKeyId: ACTIVE, encapsulationKey: publicKey }),
    });
    const sealedOnly = await web.send({
      idempotencyKey: "web-tier",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    await web.tickSend();
    expect((await web.get(sealedOnly.id)).lastError).toBe("ml-kem-768 seal encryptor cannot open");
  });

  it("rejects a private encapsulation key and a duplicate key id", async () => {
    const { publicKey, privateKey } = generated();
    await rejectsExact(
      () =>
        createOutpost({
          repositories: inMemoryRepositories(),
          providers: [new FakeEmailProvider()],
          recipientHmacKey: HMAC_KEY,
          encryption: mlKemEncryption({ activeKeyId: ACTIVE, encapsulationKey: privateKey }),
        }),
      "ml-kem-768 key was rejected",
    );
    await rejectsExact(
      () =>
        createOutpost({
          repositories: inMemoryRepositories(),
          providers: [new FakeEmailProvider()],
          recipientHmacKey: HMAC_KEY,
          encryption: mlKemEncryption({
            activeKeyId: ACTIVE,
            encapsulationKey: {
              der: publicKey.export({ type: "spki", format: "der" }) as Buffer,
              encoding: "spki",
            },
            decapsulationKeys: [
              { keyId: ACTIVE, privateKey },
              { keyId: ACTIVE, privateKey },
            ],
          }),
        }),
      "ml-kem-768 key was rejected",
    );
  });

  it("rejects a non-empty keyring that omits the active id or pairs a different private key", async () => {
    const active = generated();
    const other = generated();
    const repos = inMemoryRepositories();
    await rejectsExact(
      () =>
        createOutpost({
          repositories: repos,
          providers: [new FakeEmailProvider()],
          recipientHmacKey: HMAC_KEY,
          encryption: mlKemEncryption({
            activeKeyId: "   ",
            encapsulationKey: active.publicKey,
            decapsulationKeys: [{ keyId: ACTIVE, privateKey: active.privateKey }],
          }),
        }),
      "ml-kem-768 active key id is required",
    );
    await rejectsExact(
      () =>
        createOutpost({
          repositories: inMemoryRepositories(),
          providers: [new FakeEmailProvider()],
          recipientHmacKey: HMAC_KEY,
          encryption: mlKemEncryption({
            activeKeyId: ACTIVE,
            encapsulationKey: active.publicKey,
            decapsulationKeys: [{ keyId: RETIRED, privateKey: active.privateKey }],
          }),
        }),
      "ml-kem-768 key was rejected",
    );
    await rejectsExact(
      () =>
        createOutpost({
          repositories: inMemoryRepositories(),
          providers: [new FakeEmailProvider()],
          recipientHmacKey: HMAC_KEY,
          encryption: mlKemEncryption({
            activeKeyId: ACTIVE,
            encapsulationKey: active.publicKey,
            decapsulationKeys: [{ keyId: ACTIVE, privateKey: other.privateKey }],
          }),
        }),
      "ml-kem-768 key was rejected",
    );
    expect(repos.outbox.messages.size).toBe(0);
  });

  it("rejects a private PEM in the encapsulation role and treats an empty keyring as web-only", async () => {
    const { publicKey, privateKey } = generated();
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const repos = inMemoryRepositories();
    await rejectsExact(
      () =>
        createOutpost({
          repositories: repos,
          providers: [new FakeEmailProvider()],
          recipientHmacKey: HMAC_KEY,
          encryption: mlKemEncryption({ activeKeyId: ACTIVE, encapsulationKey: privatePem }),
        }),
      "ml-kem-768 key was rejected",
    );
    expect(repos.outbox.messages.size).toBe(0);
    expect(privatePem).toContain("PRIVATE KEY");

    const provider = new FakeEmailProvider();
    const web = createOutpost({
      repositories: inMemoryRepositories(),
      providers: [provider],
      recipientHmacKey: HMAC_KEY,
      retry: { maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 1000 },
      encryption: mlKemEncryption({
        activeKeyId: ACTIVE,
        encapsulationKey: publicKey,
        decapsulationKeys: [],
      }),
    });
    const { id } = await web.send({
      idempotencyKey: "empty-keyring",
      to: FIXTURE_TO,
      subject: "Clear subject",
      text: FIXTURE_BODY,
    });
    await web.tickSend();
    expect(provider.sent).toHaveLength(0);
    expect((await web.get(id)).lastError).toBe("ml-kem-768 seal encryptor cannot open");
    expect((await web.deps.outbox.findById(id))!.bodySealed.alg).toBe(SUITE);
  });

  it("binds an inbox envelope to the tenant and recipient", async () => {
    const { publicKey, privateKey } = generated();
    const seal = new MlKem768SealEncryptor(publicKey, ACTIVE);
    const open = new MlKem768OpenEncryptor([{ keyId: ACTIVE, privateKey }]);
    const context = {
      messageId: "inbox-1",
      column: "inbox" as const,
      tenantId: "tenant-1",
      recipientRef: "user-1",
    };
    const sealed = await seal.seal("inbox notice", context);
    expect(sealed.alg).toBe(SUITE);
    expect(sealed.bound).toBe(true);
    expect(JSON.stringify(sealed)).not.toContain("inbox notice");
    expect(await open.open(sealed, context)).toBe("inbox notice");
    await expect(open.open(sealed, { ...context, recipientRef: "user-2" })).rejects.toThrow();
    await expect(open.open(sealed, { messageId: "inbox-1", column: "body" })).rejects.toThrow();
    const rotated = new MlKem768OpenEncryptor([{ keyId: "other-key", privateKey }]);
    await expect(rotated.open(sealed, context)).rejects.toThrow();
  });
});
