import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { createAgentActionFacade, createOutpost } from "@tgoliveira/outpost";
import {
  MlKem768OpenEncryptor,
  MlKem768SealEncryptor,
  NoopLogger,
  SmtpEmailProvider,
} from "@tgoliveira/outpost/adapters";
import {
  DrizzleApiKeyRepository,
  DrizzleAuditRepository,
  DrizzleOutboxRepository,
  DrizzleSuppressionRepository,
  DrizzleWebhookEventRepository,
  createDrizzleAgentScope,
  createDrizzleSendScope,
  outpostSchema,
} from "@tgoliveira/outpost/drizzle";
import { authorizeAction, authorizeInbox, reauthorize, resolveAction, TENANT_ID, PRINCIPAL_ID } from "./catalog.mjs";

const EMAIL_KEY_ID = "example-pq-email";
const INBOX_KEY_ID = "example-pq-inbox";
const SUITE = "ml-kem-768-hkdf-sha256-aes-256-gcm";

export function openDatabase() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
  const db = drizzle(pool, { schema: outpostSchema });
  return { pool, db };
}

function repositories(handle) {
  return {
    outbox: new DrizzleOutboxRepository(handle),
    suppressions: new DrizzleSuppressionRepository(handle),
    audit: new DrizzleAuditRepository(handle),
    apiKeys: new DrizzleApiKeyRepository(handle),
    webhookEvents: new DrizzleWebhookEventRepository(handle),
  };
}

function emailEncryption(role) {
  const encapsulationKey = process.env.OUTPOST_EXAMPLE_EMAIL_PUBLIC;
  if (!encapsulationKey) throw new Error("email encapsulation key is required");
  if (role !== "open") {
    return { mode: "ml-kem-768", activeKeyId: EMAIL_KEY_ID, encapsulationKey };
  }
  const privateKey = process.env.OUTPOST_EXAMPLE_EMAIL_PRIVATE;
  if (!privateKey) throw new Error("email private key is required");
  return {
    mode: "ml-kem-768",
    activeKeyId: EMAIL_KEY_ID,
    encapsulationKey,
    decapsulationKeys: [{ keyId: EMAIL_KEY_ID, privateKey }],
  };
}

function inboxEncryptors(mode) {
  const publicKey = process.env.OUTPOST_EXAMPLE_INBOX_PUBLIC;
  if (!publicKey) throw new Error("inbox public key is required");
  const inboxSeal = new MlKem768SealEncryptor(publicKey, INBOX_KEY_ID);
  if (inboxSeal.alg !== SUITE) throw new Error("inbox sealer is not the ML-KEM-768 suite");
  if (mode === "seal") return { inboxSeal };
  const privateKey = process.env.OUTPOST_EXAMPLE_INBOX_PRIVATE;
  if (!privateKey) throw new Error("inbox private key is required");
  return {
    inboxSeal,
    inboxOpen: new MlKem768OpenEncryptor([{ keyId: INBOX_KEY_ID, privateKey }]),
  };
}

function retention() {
  const raw = process.env.OUTPOST_EXAMPLE_INBOX_TTL_DAYS;
  return raw ? { inboxTtlDays: Number(raw) } : undefined;
}

class HostDoesNotSend {
  constructor() {
    this.name = "smtp";
    this.idempotentAcceptance = false;
  }

  async send() {
    throw new Error("stdio host does not send");
  }

  async verifyWebhook() {
    throw new Error("stdio host does not verify webhooks");
  }
}

function baseOutpost(handle, provider, role) {
  return createOutpost({
    repositories: repositories(handle),
    providers: [provider],
    defaultProvider: "smtp",
    recipientHmacKey: process.env.OUTPOST_EXAMPLE_HMAC,
    encryption: emailEncryption(role),
    logger: new NoopLogger(),
    domainValidation: { syntax: true, mx: false },
    ...(retention() ? { retention: retention() } : {}),
    agentActions: {
      repository: createDrizzleAgentScope(handle).actions,
      reauthorize,
    },
  });
}

export function facadeFor(handle, mode) {
  const outpost = baseOutpost(handle, new HostDoesNotSend(), "seal");
  return createAgentActionFacade(createDrizzleAgentScope(handle).actions, {
    principalId: PRINCIPAL_ID,
    tenantId: TENANT_ID,
    resolve: resolveAction,
    authorize: authorizeAction,
    authorizeInbox,
    retention: outpost.deps.config.retention,
    ...inboxEncryptors(mode),
    enqueueEmail: (input, managed) =>
      outpost.sendWithin(input, createDrizzleSendScope(handle), {
        managedActionId: managed.actionId,
      }),
  });
}

export function workerOutpost(handle) {
  const provider = new SmtpEmailProvider({
    name: "smtp",
    host: "127.0.0.1",
    port: Number(process.env.OUTPOST_EXAMPLE_SMTP_PORT),
    secure: false,
    from: "Example <no-reply@example.test>",
  });
  return baseOutpost(handle, provider, "open");
}
