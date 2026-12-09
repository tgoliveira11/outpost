import { ValidationError } from "./errors.js";

/**
 * Private agent actions. The model supplies an action name and a reference.
 * Recipient and content come from the trusted host, never from this record's
 * status projection.
 */

/** Metadata key on a managed outbox row. Value is `{ actionId }` only. */
export const MANAGED_EMAIL_METADATA_KEY = "outpostManagedEmail";

/**
 * Prefix of the outbox idempotency key for one managed email occurrence.
 * `send` and `sendWithin` reject every key in this namespace.
 */
export const AGENT_EMAIL_IDEMPOTENCY_PREFIX = "opact1.";

export const AGENT_ACTION_STATES = [
  "refused",
  "unavailable",
  "queued",
  "committed",
  "accepted",
  "ambiguous",
  "failed",
] as const;

export type AgentActionState = (typeof AGENT_ACTION_STATES)[number];

export type AgentActionChannel = "inbox" | "email";

export type AgentAuthorization = "allow" | "refuse" | "unavailable";

/** Status returned to an authorized caller. No recipient, body, subject, or reference. */
export interface AgentActionStatus {
  readonly id?: string;
  readonly state: AgentActionState;
  readonly channel?: AgentActionChannel;
}

/** Unambiguous occurrence identity. Each part is base64url, so the join cannot alias. */
export function agentCanonicalKey(tenantId: string, action: string, occurrenceId: string): string {
  return `${encodePart(tenantId)}.${encodePart(action)}.${encodePart(occurrenceId)}`;
}

/** Outbox idempotency key for that occurrence. Only the managed enqueue may write it. */
export function agentEmailIdempotencyKey(tenantId: string, action: string, occurrenceId: string): string {
  return `${AGENT_EMAIL_IDEMPOTENCY_PREFIX}${agentCanonicalKey(tenantId, action, occurrenceId)}`;
}

export function isReservedAgentIdempotencyKey(key: string): boolean {
  return key.startsWith(AGENT_EMAIL_IDEMPOTENCY_PREFIX) || key.trim().startsWith(AGENT_EMAIL_IDEMPOTENCY_PREFIX);
}

export function assertPublicIdempotencyKey(key: unknown): void {
  if (typeof key !== "string" || key.trim() === "") {
    throw new ValidationError("idempotencyKey is required");
  }
  if (isReservedAgentIdempotencyKey(key)) {
    throw new ValidationError("reserved idempotency key is not accepted");
  }
}

export function readManagedEmailActionId(metadata: Record<string, unknown>): string | null {
  const raw = metadata[MANAGED_EMAIL_METADATA_KEY];
  if (typeof raw !== "object" || raw === null) return null;
  const actionId = (raw as { actionId?: unknown }).actionId;
  if (!isManagedActionId(actionId)) return null;
  return actionId;
}

export interface ManagedEmailBindingSource {
  readonly channel: string | null;
  readonly messageId: string | null;
  readonly occurrenceId: string | null;
  readonly canonicalKey: string | null;
  readonly tenantId: string;
  readonly action: string;
}

/**
 * The outbox row is this action's email only when `messageId` matches and
 * `canonicalKey` is the occurrence key. A mismatch is not a binding.
 */
export function isCanonicalManagedEmailBinding(
  row: ManagedEmailBindingSource | null | undefined,
  messageId: string,
): boolean {
  if (!row || row.channel !== "email" || row.messageId !== messageId) return false;
  if (row.occurrenceId === null || row.canonicalKey === null) return false;
  if (row.occurrenceId.length === 0 || row.canonicalKey.length === 0) return false;
  return row.canonicalKey === agentCanonicalKey(row.tenantId, row.action, row.occurrenceId);
}

/** `send` and `sendWithin` reject this key. The host binding writes it separately. */
export function assertPublicMetadata(metadata: unknown): void {
  if (metadata === undefined || metadata === null) return;
  if (typeof metadata !== "object" || Array.isArray(metadata)) return;
  if (Object.prototype.hasOwnProperty.call(metadata, MANAGED_EMAIL_METADATA_KEY)) {
    throw new ValidationError("reserved metadata is not accepted");
  }
}

export function assertManagedActionId(actionId: unknown): string {
  if (!isManagedActionId(actionId)) throw new ValidationError("managed action id is required");
  return actionId;
}

function encodePart(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function isManagedActionId(actionId: unknown): actionId is string {
  return (
    typeof actionId === "string" &&
    actionId.length > 0 &&
    actionId.length <= 200 &&
    actionId.trim() === actionId
  );
}
