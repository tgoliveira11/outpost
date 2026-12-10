/**
 * Tool argument and result contracts for the private stdio slice.
 * The host is already bound to a principal. These schemas never accept
 * tenant, actor, recipient, template, subject, body, transport, or secrets.
 *
 * The root adapter maps core outcomes onto this closed set before they
 * reach the tool. This module does not translate legacy names.
 */

export const CANONICAL_STATES = Object.freeze([
  "queued",
  "unavailable",
  "refused",
  "accepted",
  "acceptance_unknown",
  "available",
  "read",
  "delivered",
  "failed",
]);

/**
 * Early outcomes may omit id and channel. A persisted action always has an id.
 * `accepted` is provider acceptance. `available` is the internal inbox.
 */
export const EARLY_STATES = Object.freeze(["refused", "unavailable"]);

/** Machine codes only. Free-text reasons are dropped, not forwarded. */
export const REASONS = Object.freeze([
  "not_allowed",
  "scope_denied",
  "actor_revoked",
  "policy_refused",
  "eligibility_unavailable",
  "catalog_unavailable",
  "suppressed",
  "acceptance_uncertain",
  "provider_permanent",
  "provider_transient",
  "retries_exhausted",
  "handler_failed",
  "conflict",
  "store_unavailable",
  "rate_limited",
]);

export const CHANNELS = Object.freeze(["email", "inbox"]);

const STATE_SET = new Set(CANONICAL_STATES);
const EARLY_SET = new Set(EARLY_STATES);
const REASON_SET = new Set(REASONS);
const CHANNEL_SET = new Set(CHANNELS);

/** 1–64 ASCII identifier characters. Not free text. */
export const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Copy only id, state, and allowlisted reason/channel.
 * Returns null when the view cannot be expressed in the public contract.
 * Unknown reason and channel strings are omitted. A non-UUID id is never copied.
 * @param {unknown} value
 */
export function projectActionView(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  if (typeof record.state !== "string" || !STATE_SET.has(record.state)) return null;
  const early = EARLY_SET.has(record.state);
  /** @type {{ id?: string, state: string, reason?: string, channel?: string }} */
  const projected = { state: record.state };
  if (record.id !== undefined && record.id !== null) {
    if (typeof record.id !== "string" || !UUID_PATTERN.test(record.id)) return null;
    projected.id = record.id;
  } else if (!early) {
    return null;
  }
  if (record.reason !== undefined && record.reason !== null) {
    if (typeof record.reason === "string" && REASON_SET.has(record.reason)) {
      projected.reason = record.reason;
    }
  }
  const channelAllowed =
    typeof record.channel === "string" && CHANNEL_SET.has(record.channel);
  if (channelAllowed) {
    projected.channel = record.channel;
  } else if (!early && (record.channel === undefined || record.channel === null || !channelAllowed)) {
    return null;
  }
  if (!early && projected.id === undefined) return null;
  return projected;
}

export const NOT_FOUND = Object.freeze({ result: "not_found" });
export const UNAVAILABLE = Object.freeze({ error: "unavailable" });
