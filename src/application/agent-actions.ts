import { randomUUID } from "node:crypto";
import {
  agentCanonicalKey,
  agentEmailIdempotencyKey,
  assertPublicMetadata,
  isCanonicalManagedEmailBinding,
  type AgentActionChannel,
  type AgentActionStatus,
  type AgentAuthorization,
} from "../domain/agent-action.js";
import { ValidationError } from "../domain/errors.js";
import type { Sealed } from "../domain/message.js";
import { assertInboxTtlDays, type RetentionPolicy } from "../domain/retention.js";
import type { EnqueueInput } from "./enqueue-message.js";
import type { Encryptor, SealContext } from "../ports/crypto.js";
import type { Clock } from "../ports/services.js";
import type {
  AgentActionDispatchGuard,
  AgentActionRecord,
  AgentActionRepository,
  AgentReauthorize,
  AgentReauthorizeInput,
} from "../ports/agent-actions.js";

const INBOX_DAY_MS = 24 * 60 * 60 * 1000;

const MAX_TOKEN = 200;
const MAX_INBOX_BODY = 100_000;

export interface AgentResolveInput {
  readonly principalId: string;
  readonly tenantId: string;
  readonly action: string;
  readonly reference: string;
}

export type AgentResolution =
  | { readonly decision: "refuse" }
  | { readonly decision: "unavailable" }
  | {
      readonly decision: "allow";
      readonly occurrenceId: string;
      readonly channel: "inbox";
      readonly recipientRef: string;
      readonly body: string;
    }
  | {
      readonly decision: "allow";
      readonly occurrenceId: string;
      readonly channel: "email";
      readonly email: EnqueueInput;
    };

export interface AgentAuthorizeInput {
  readonly principalId: string;
  readonly tenantId: string;
  readonly action: string;
  readonly reference: string;
  readonly occurrenceId: string;
}

export interface AgentInboxAuthorizeInput {
  readonly principalId: string;
  readonly tenantId: string;
  readonly recipientRef: string;
}

export interface AgentActionBindings {
  readonly principalId: string;
  readonly tenantId: string;
  /** Trusted catalog. Supplies occurrence identity and delivery parameters. */
  readonly resolve: (input: AgentResolveInput) => Promise<AgentResolution>;
  /** Read authorization for an existing occurrence. Does not deliver anything. */
  readonly authorize: (input: AgentAuthorizeInput) => Promise<AgentAuthorization>;
  /** Required before any inbox query. */
  readonly authorizeInbox: (input: AgentInboxAuthorizeInput) => Promise<AgentAuthorization>;
  /**
   * Host enqueue on the same transaction as the action row.
   * Required for email. Pass `managed.actionId` to `sendWithin` as
   * `managedActionId`. Do not copy that id into `input.metadata`.
   */
  readonly enqueueEmail?: (
    input: EnqueueInput,
    managed: { readonly actionId: string },
  ) => Promise<{ id: string }>;
  /**
   * Seal-only encryptor for inbox bodies. `alg: "plain"` is rejected.
   * A stdio write/status session passes this and does not pass `inboxOpen`.
   */
  readonly inboxSeal?: Encryptor;
  /** Open-capable encryptor for a trusted read host. Absent means inbox stays closed. */
  readonly inboxOpen?: Encryptor;
  readonly clock?: Clock;
  /**
   * Resolved `createOutpost` retention policy (`outpost.deps.config.retention`).
   * `inboxTtlDays` is copied into `expires_at` for this insert only. A later
   * change to the policy does not move a deadline already stored.
   */
  readonly retention: Pick<RetentionPolicy, "inboxTtlDays">;
}

export interface AgentActionFacade {
  requestAction(input: { action: string; reference: string }): Promise<AgentActionStatus>;
  getActionStatus(input: { id: string }): Promise<AgentActionStatus>;
  readInbox(input: { recipientRef: string }): Promise<
    | { readonly state: "allow"; readonly messages: readonly InboxView[] }
    | { readonly state: "refused" }
    | { readonly state: "unavailable" }
  >;
}

export interface InboxView {
  readonly id: string;
  readonly body: string;
  readonly createdAt: Date;
}

export function createAgentActionFacade(
  repository: AgentActionRepository,
  bindings: AgentActionBindings,
): AgentActionFacade {
  return new Facade(repository, bindings);
}

class Facade implements AgentActionFacade {
  constructor(
    private readonly repository: AgentActionRepository,
    private readonly bindings: AgentActionBindings,
  ) {}

  async requestAction(input: { action: string; reference: string }): Promise<AgentActionStatus> {
    const action = token(input?.action, "action");
    const reference = token(input?.reference, "reference");
    const principalId = token(this.bindings.principalId, "principalId");
    const tenantId = token(this.bindings.tenantId, "tenantId");

    const resolution = await this.bindings.resolve({ principalId, tenantId, action, reference });
    if (resolution.decision === "refuse") {
      const row = await this.repository.insert(baseRow({
        tenantId,
        actorId: principalId,
        action,
        reference,
        state: "refused",
      }));
      return statusOf(row);
    }
    if (resolution.decision === "unavailable") {
      const row = await this.repository.insert(baseRow({
        tenantId,
        actorId: principalId,
        action,
        reference,
        state: "unavailable",
      }));
      return statusOf(row);
    }
    if (resolution.decision !== "allow") {
      const row = await this.repository.insert(baseRow({
        tenantId,
        actorId: principalId,
        action,
        reference,
        state: "refused",
      }));
      return statusOf(row);
    }

    const occurrenceId = token(resolution.occurrenceId, "occurrenceId");
    const canonicalKey = agentCanonicalKey(tenantId, action, occurrenceId);
    return this.repository.withCanonical(canonicalKey, () =>
      this.placeAllowed(resolution, { tenantId, principalId, action, reference, occurrenceId, canonicalKey }),
    );
  }

  private async placeAllowed(
    resolution: Extract<AgentResolution, { decision: "allow" }>,
    ids: {
      tenantId: string;
      principalId: string;
      action: string;
      reference: string;
      occurrenceId: string;
      canonicalKey: string;
    },
  ): Promise<AgentActionStatus> {
    const { tenantId, principalId, action, reference, occurrenceId, canonicalKey } = ids;
    if (resolution.channel === "inbox") {
      const recipientRef = token(resolution.recipientRef, "recipientRef");
      if (typeof resolution.body !== "string" || resolution.body.length === 0) {
        throw new ValidationError("inbox body is required");
      }
      if (resolution.body.length > MAX_INBOX_BODY) {
        throw new ValidationError("inbox body is too long");
      }
      const seal = requireInboxSeal(this.bindings.inboxSeal);
      const ttlDays = assertInboxTtlDays(this.bindings.retention.inboxTtlDays);
      const placed = await this.repository.insertCanonical({
        ...baseRow({
          tenantId,
          actorId: principalId,
          action,
          reference,
          state: "queued",
        }),
        canonicalKey,
        occurrenceId,
        channel: "inbox",
      });
      if (!placed.created) return statusOf(placed.record);
      const inboxId = randomUUID();
      const now = this.bindings.clock?.now() ?? new Date();
      const expiresAt = new Date(now.getTime() + ttlDays * INBOX_DAY_MS);
      let bodySealed: Sealed;
      try {
        bodySealed = await sealInboxBody(seal, resolution.body, inboxId, tenantId, recipientRef);
      } catch (error) {
        const current = await this.repository.findById(placed.record.id);
        if (current && current.state === "queued" && current.inboxMessageId == null) {
          await this.repository.update(current.id, { state: "failed" }).catch(() => undefined);
        }
        throw error;
      }
      const inbox = await this.repository.insertInbox({
        id: inboxId,
        tenantId,
        recipientRef,
        actionId: placed.record.id,
        bodySealed,
        expiresAt,
      });
      const committed = await this.repository.update(placed.record.id, {
        state: "committed",
        inboxMessageId: inbox.id,
      });
      return statusOf(committed ?? { ...placed.record, state: "committed", channel: "inbox" });
    }

    if (resolution.channel !== "email") {
      throw new ValidationError("unsupported agent action channel");
    }
    if (!this.bindings.enqueueEmail) {
      throw new ValidationError("enqueueEmail is required for managed email");
    }
    const email = resolution.email;
    if (!email || typeof email !== "object") {
      throw new ValidationError("managed email parameters are required");
    }
    assertManagedEmailInput(email);
    assertPublicMetadata(email.metadata);
    const placed = await this.repository.insertCanonical({
      ...baseRow({
        tenantId,
        actorId: principalId,
        action,
        reference,
        state: "queued",
      }),
      canonicalKey,
      occurrenceId,
      channel: "email",
    });
    if (!placed.created) return statusOf(placed.record);
    let enqueued: { id: string };
    try {
      enqueued = await this.bindings.enqueueEmail(
        {
          ...email,
          idempotencyKey: agentEmailIdempotencyKey(tenantId, action, occurrenceId),
          metadata: email.metadata,
        },
        { actionId: placed.record.id },
      );
    } catch (error) {
      const current = await this.repository.findById(placed.record.id);
      if (current && current.messageId === null) {
        await this.repository.update(current.id, { state: "failed" }).catch(() => undefined);
      }
      throw error;
    }
    const linked = await this.repository.assignOwnedMessage(placed.record.id, enqueued.id);
    if (!linked || linked.messageId !== enqueued.id) {
      throw new ValidationError("managed email is not bound");
    }
    return statusOf(linked);
  }

  async getActionStatus(input: { id: string }): Promise<AgentActionStatus> {
    const id = token(input?.id, "id");
    const principalId = token(this.bindings.principalId, "principalId");
    const tenantId = token(this.bindings.tenantId, "tenantId");
    const row = await this.repository.findById(id);
    if (!row || row.tenantId !== tenantId) return { state: "refused" };
    if (row.occurrenceId === null) {
      if (row.actorId !== principalId) return { state: "refused" };
      return statusOf(row);
    }
    const decision = await this.bindings.authorize({
      principalId,
      tenantId,
      action: row.action,
      reference: row.reference,
      occurrenceId: row.occurrenceId,
    });
    if (decision === "unavailable") return { state: "unavailable" };
    if (decision !== "allow") return { state: "refused" };
    return statusOf(row);
  }

  async readInbox(input: { recipientRef: string }): Promise<
    | { readonly state: "allow"; readonly messages: readonly InboxView[] }
    | { readonly state: "refused" }
    | { readonly state: "unavailable" }
  > {
    const recipientRef = token(input?.recipientRef, "recipientRef");
    const principalId = token(this.bindings.principalId, "principalId");
    const tenantId = token(this.bindings.tenantId, "tenantId");
    const opener = this.bindings.inboxOpen;
    if (!opener || opener.alg === "plain") return { state: "unavailable" };
    const decision = await this.bindings.authorizeInbox({ principalId, tenantId, recipientRef });
    if (decision === "unavailable") return { state: "unavailable" };
    if (decision !== "allow") return { state: "refused" };
    const rows = await this.repository.listInbox(tenantId, recipientRef);
    const now = (this.bindings.clock?.now() ?? new Date()).getTime();
    const messages: InboxView[] = [];
    for (const row of rows) {
      if (row.tenantId !== tenantId || row.recipientRef !== recipientRef) continue;
      if (row.expiresAt.getTime() <= now) continue;
      if (!isReadableInboxSeal(row.bodySealed)) continue;
      const action = await this.repository.findById(row.actionId);
      if (
        !action ||
        action.tenantId !== tenantId ||
        action.channel !== "inbox" ||
        action.state !== "committed" ||
        action.inboxMessageId !== row.id
      ) {
        continue;
      }
      try {
        const body = await opener.open(row.bodySealed, inboxContext(row.id, tenantId, recipientRef));
        messages.push({ id: row.id, body, createdAt: row.createdAt });
      } catch {
        // A wrong key, a rotated key, or a mismatched context stays closed.
      }
    }
    return { state: "allow", messages };
  }
}

function statusOf(row: Pick<AgentActionRecord, "id" | "state" | "channel">): AgentActionStatus {
  const status: AgentActionStatus = { id: row.id, state: row.state };
  if (row.channel) return { ...status, channel: row.channel };
  return status;
}

function baseRow(input: {
  tenantId: string;
  actorId: string;
  action: string;
  reference: string;
  state: AgentActionRecord["state"];
}): NewRow {
  return {
    tenantId: input.tenantId,
    canonicalKey: null,
    actorId: input.actorId,
    action: input.action,
    reference: input.reference,
    occurrenceId: null,
    channel: null,
    state: input.state,
  };
}

interface NewRow {
  tenantId: string;
  canonicalKey: string | null;
  actorId: string;
  action: string;
  reference: string;
  occurrenceId: string | null;
  channel: AgentActionChannel | null;
  state: AgentActionRecord["state"];
}

function requireInboxSeal(encryptor: Encryptor | undefined): Encryptor {
  if (!encryptor || encryptor.alg === "plain") {
    throw new ValidationError("inbox encryption is required");
  }
  return encryptor;
}

function inboxContext(messageId: string, tenantId: string, recipientRef: string): SealContext {
  return { messageId, column: "inbox", tenantId, recipientRef };
}

function isReadableInboxSeal(sealed: Sealed): boolean {
  return (
    sealed.alg !== "plain" &&
    sealed.alg !== "redacted" &&
    sealed.bound === true &&
    typeof sealed.ciphertext === "string" &&
    sealed.ciphertext.length > 0
  );
}

async function sealInboxBody(
  seal: Encryptor,
  body: string,
  messageId: string,
  tenantId: string,
  recipientRef: string,
): Promise<Sealed> {
  let sealed: Sealed;
  try {
    sealed = await seal.seal(body, inboxContext(messageId, tenantId, recipientRef));
  } catch {
    throw new ValidationError("inbox encryption is required");
  }
  if (!isReadableInboxSeal(sealed)) throw new ValidationError("inbox encryption is required");
  return sealed;
}

function assertManagedEmailInput(email: EnqueueInput): void {
  if (typeof email.to !== "string" || email.to.trim() === "") {
    throw new ValidationError("managed email recipient is required");
  }
  if (email.subject !== undefined && typeof email.subject !== "string") {
    throw new ValidationError("managed email subject is invalid");
  }
  if (email.html !== undefined && typeof email.html !== "string") {
    throw new ValidationError("managed email body is invalid");
  }
  if (email.text !== undefined && typeof email.text !== "string") {
    throw new ValidationError("managed email body is invalid");
  }
  if (email.provider !== undefined && typeof email.provider !== "string") {
    throw new ValidationError("managed email provider is invalid");
  }
  if (email.idempotencyKey !== undefined && typeof email.idempotencyKey !== "string") {
    throw new ValidationError("managed email idempotency key is invalid");
  }
}

function token(value: unknown, name: string): string {
  if (typeof value !== "string") throw new ValidationError(`${name} is required`);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TOKEN) throw new ValidationError(`${name} is required`);
  if (trimmed.includes("\n") || trimmed.includes("\r")) throw new ValidationError(`${name} is invalid`);
  return trimmed;
}

export type ManagedEmailEffect =
  | { readonly effect: "proceed"; readonly uncertain: boolean }
  | { readonly effect: "refuse" }
  | { readonly effect: "unavailable" }
  | { readonly effect: "unbound" }
  | { readonly effect: "stop"; readonly reason: "acceptance_ambiguous" | "agent_action_not_sendable" };

/**
 * Re-check policy for one managed email before the provider call.
 * The action is read first. Policy and every state write run only when the
 * outbox id and the canonical occurrence match. A mismatch writes nothing.
 * Uncertain providers take a fence to `ambiguous` before the caller may send,
 * and a later claim does not send.
 */
export async function evaluateManagedEmailDispatch(input: {
  readonly repository: AgentActionRepository | undefined;
  readonly reauthorize: AgentReauthorize | undefined;
  readonly idempotentAcceptance: boolean;
  /** Finite replay window. Absent means no automatic replay after the first attempt. */
  readonly idempotencyWindowMs?: number;
  readonly now: Date;
  /** Outbox id. Resend sends this as `Idempotency-Key`. */
  readonly outboxMessageId: string;
  readonly actionId: string;
}): Promise<ManagedEmailEffect> {
  const repository = input.repository;
  if (!repository) return { effect: "unbound" };
  const row = await repository.findById(input.actionId);
  if (!row || !row.canonicalKey || !isCanonicalManagedEmailBinding(row, input.outboxMessageId)) {
    return { effect: "unbound" };
  }
  const guard: AgentActionDispatchGuard = {
    messageId: input.outboxMessageId,
    canonicalKey: row.canonicalKey,
    states: [row.state],
  };
  if (!input.reauthorize) {
    const wrote = await repository.update(row.id, { state: "refused" }, guard);
    if (!wrote) return { effect: "stop", reason: "acceptance_ambiguous" };
    return { effect: "refuse" };
  }
  if (row.state === "ambiguous") return { effect: "stop", reason: "acceptance_ambiguous" };
  if (row.state === "accepted" || row.state === "refused" || row.state === "failed" || row.state === "committed") {
    return { effect: "stop", reason: "agent_action_not_sendable" };
  }
  if (row.state !== "queued" && row.state !== "unavailable") {
    return { effect: "stop", reason: "agent_action_not_sendable" };
  }
  const decision = await input.reauthorize(reauthorizeInput(row));
  if (decision === "refuse") {
    const wrote = await repository.update(row.id, { state: "refused" }, guard);
    if (!wrote) return { effect: "stop", reason: "acceptance_ambiguous" };
    return { effect: "refuse" };
  }
  if (decision !== "allow") {
    const wrote = await repository.update(row.id, { state: "unavailable" }, guard);
    if (!wrote) return { effect: "stop", reason: "acceptance_ambiguous" };
    return { effect: "unavailable" };
  }
  if (!input.idempotentAcceptance) {
    const claimed = await repository.claimUncertainAttempt(row.id, row.attemptFence, {
      ...guard,
      states: ["queued", "unavailable"],
    });
    if (!claimed) return { effect: "stop", reason: "acceptance_ambiguous" };
    return { effect: "proceed", uncertain: true };
  }
  if (row.firstAttemptAt) {
    const windowMs = input.idempotencyWindowMs;
    const elapsed = input.now.getTime() - row.firstAttemptAt.getTime();
    const insideWindow = windowMs !== undefined && elapsed >= 0 && elapsed < windowMs;
    if (!insideWindow) {
      const wrote = await repository.update(row.id, { state: "ambiguous" }, guard);
      if (!wrote) return { effect: "stop", reason: "acceptance_ambiguous" };
      return { effect: "stop", reason: "acceptance_ambiguous" };
    }
    return { effect: "proceed", uncertain: false };
  }
  const marked = await repository.markFirstAttempt(row.id, input.now, guard);
  if (!marked?.firstAttemptAt) return { effect: "stop", reason: "acceptance_ambiguous" };
  return { effect: "proceed", uncertain: false };
}

function reauthorizeInput(row: AgentActionRecord): AgentReauthorizeInput {
  return {
    actionId: row.id,
    tenantId: row.tenantId,
    actorId: row.actorId,
    action: row.action,
    reference: row.reference,
    occurrenceId: row.occurrenceId as string,
  };
}
