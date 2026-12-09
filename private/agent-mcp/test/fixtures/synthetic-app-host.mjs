import { createAgentActionFacade, createOutpost } from "../../../../dist/index.js";
import { HybridOpenEncryptor, HybridSealEncryptor, NoopLogger } from "../../../../dist/adapters/index.js";
import {
  DrizzleApiKeyRepository,
  DrizzleAuditRepository,
  DrizzleOutboxRepository,
  DrizzleSuppressionRepository,
  DrizzleWebhookEventRepository,
  createDrizzleAgentScope,
  createDrizzleSendScope,
} from "../../../../dist/adapters/drizzle/index.js";
import { authorizeAction, authorizeInbox, loadIdentity, resolveAction } from "./synthetic-catalog.mjs";
import { openSession } from "./synthetic-database.mjs";

const CORE_TO_PROTOCOL = {
  queued: "queued",
  unavailable: "unavailable",
  refused: "refused",
  accepted: "accepted",
  ambiguous: "acceptance_unknown",
  committed: "available",
  failed: "failed",
};

/**
 * The MCP process can enqueue. It cannot send.
 */
class McpDoesNotSend {
  /**
   * @param {string} name
   */
  constructor(name) {
    this.name = name;
    this.idempotentAcceptance = false;
  }

  async send() {
    throw new Error("MCP host does not send");
  }

  async verifyWebhook() {
    throw new Error("MCP host does not verify webhooks");
  }
}

/**
 * @param {import("../../../../dist/adapters/drizzle/index.js").OutpostDb} handle
 */
function repositories(handle) {
  return {
    outbox: new DrizzleOutboxRepository(handle),
    suppressions: new DrizzleSuppressionRepository(handle),
    audit: new DrizzleAuditRepository(handle),
    apiKeys: new DrizzleApiKeyRepository(handle),
    webhookEvents: new DrizzleWebhookEventRepository(handle),
  };
}

const INBOX_KEY_ID = "synthetic-inbox";

/**
 * @param {"seal" | "open"} mode
 */
function inboxKeys(mode) {
  const publicKey = process.env.OUTPOST_AGENT_INBOX_SEAL_KEY;
  if (!publicKey) throw new Error("inbox encryption is required");
  const inboxSeal = new HybridSealEncryptor(publicKey, INBOX_KEY_ID);
  if (mode === "seal") return { inboxSeal };
  const privateKey = process.env.OUTPOST_AGENT_INBOX_OPEN_KEY;
  if (!privateKey) throw new Error("inbox encryption is required");
  return { inboxSeal, inboxOpen: new HybridOpenEncryptor(privateKey, INBOX_KEY_ID) };
}

/**
 * @param {import("../../../../dist/adapters/drizzle/index.js").OutpostDb} handle
 * @param {"seal" | "open"} mode
 */
function facadeFor(handle, mode) {
  const identity = loadIdentity();
  const outpost = createOutpost({
    repositories: repositories(handle),
    providers: [new McpDoesNotSend("fake")],
    recipientHmacKey: identity.hmacKey,
    logger: new NoopLogger(),
  });
  return createAgentActionFacade(createDrizzleAgentScope(handle).actions, {
    principalId: identity.principalId,
    tenantId: identity.tenantId,
    resolve: resolveAction,
    authorize: authorizeAction,
    authorizeInbox,
    retention: outpost.deps.config.retention,
    ...inboxKeys(mode),
    enqueueEmail: (input, managed) =>
      outpost.sendWithin(input, createDrizzleSendScope(handle), {
        managedActionId: managed.actionId,
      }),
  });
}

/**
 * @param {{ id?: string, state?: string, channel?: string | null }} status
 * @param {"request" | "status"} kind
 */
export function toProtocolStatus(status, kind) {
  if (!status || typeof status.state !== "string") return null;
  const state = CORE_TO_PROTOCOL[status.state];
  if (!state) return null;
  const reason =
    state === "acceptance_unknown"
      ? "acceptance_uncertain"
      : state === "refused"
        ? "policy_refused"
        : state === "unavailable"
          ? kind === "status" && !status.id
            ? "eligibility_unavailable"
            : "catalog_unavailable"
          : undefined;
  const channel = status.channel === "email" || status.channel === "inbox" ? status.channel : undefined;
  if ((state === "refused" || state === "unavailable") && !channel) {
    if (kind === "status" && state === "refused" && !status.id) return null;
    const early = reason ? { state, reason } : { state };
    return typeof status.id === "string" && status.id.length > 0 ? { id: status.id, ...early } : early;
  }
  if (!status.id || !channel) return null;
  return {
    id: status.id,
    state,
    ...(reason ? { reason } : {}),
    channel: status.channel,
  };
}

/**
 * Fixed MCP factory. Tool arguments cannot change tenant, actor, or recipient.
 */
export default async function createHost() {
  const session = await openSession();
  return {
    async requestAction(input) {
      const status = await session.db.transaction(async (tx) => {
        return facadeFor(tx, "seal").requestAction(input);
      });
      return toProtocolStatus(status, "request");
    },
    async getActionStatus(input) {
      const status = await facadeFor(session.db, "seal").getActionStatus(input);
      return toProtocolStatus(status, "status");
    },
    async close() {
      await session.close();
    },
  };
}

/**
 * Host-only inbox read. The recipient comes from the test environment.
 * This function is not an MCP tool.
 */
export async function readTrustedInbox() {
  const session = await openSession();
  try {
    const identity = loadIdentity();
    return await facadeFor(session.db, "open").readInbox({ recipientRef: identity.recipientRef });
  } finally {
    await session.close();
  }
}
