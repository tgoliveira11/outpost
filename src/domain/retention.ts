/**
 * Retention policy domain types (TDR §3.9, §5.5).
 *
 * Operational data (the outbox payload) and audit data have independent TTLs.
 * The default action on purge is REDACTION, not deletion: the PII payload is
 * wiped while the audit row (metadata + HMAC) survives. This satisfies data
 * minimization without destroying the audit trail.
 */

export interface RetentionPolicy {
  /** Age (days) after which a terminal outbox row's PII may be purged. */
  readonly operationalTtlDays: number;
  /** Age (days) after which audit events may be deleted. */
  readonly auditTtlDays: number;
  /** When true (default) purge redacts PII; when false it deletes the row. */
  readonly redactOnPurge: boolean;
  /**
   * Grace window (hours) after a message reaches a terminal state during which
   * it is NOT purged, so late webhooks (delivery/bounce) can still arrive.
   * Purging earlier would break bounce/complaint handling.
   */
  readonly webhookWindowHours: number;
  /**
   * Age (days) after which an inbox body is unreadable and may be redacted.
   * Independent of the email webhook window. The default is 30 days.
   */
  readonly inboxTtlDays: number;
  /** Rows deleted/redacted per batch, to avoid long table locks. */
  readonly batchSize: number;
  /**
   * Milliseconds to wait after a full outbox, inbox, or audit batch.
   * An empty batch ends that loop. A short batch does not wait.
   * A non-finite or non-positive value does not wait.
   */
  readonly batchPauseMs: number;
}

export const DEFAULT_RETENTION: RetentionPolicy = {
  operationalTtlDays: 30,
  inboxTtlDays: 30,
  auditTtlDays: 365,
  redactOnPurge: true,
  webhookWindowHours: 72,
  batchSize: 1000,
  batchPauseMs: 50,
};

/** Inbox retention must be a positive finite number of days. */
export function assertInboxTtlDays(days: number): number {
  if (!Number.isFinite(days) || days <= 0) {
    throw new Error("inboxTtlDays must be a positive finite number");
  }
  return days;
}

/** Pause used between full retention batches. Non-finite and non-positive values wait 0ms. */
export function normalizeBatchPauseMs(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return ms;
}

/** Resolves immediately when `ms` is not a positive finite duration. */
export function waitForBatchPause(ms: number): Promise<void> {
  const pause = normalizeBatchPauseMs(ms);
  if (pause === 0) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, pause);
  });
}

/**
 * The cutoff before which a terminal message becomes eligible for purge:
 * it must be older than the operational TTL AND past the webhook window.
 * Returns the latest (most conservative) of the two cutoffs.
 */
export function purgeCutoff(policy: RetentionPolicy, now: Date): Date {
  const ttlCutoff = now.getTime() - policy.operationalTtlDays * 24 * 60 * 60 * 1000;
  const windowCutoff = now.getTime() - policy.webhookWindowHours * 60 * 60 * 1000;
  return new Date(Math.min(ttlCutoff, windowCutoff));
}
