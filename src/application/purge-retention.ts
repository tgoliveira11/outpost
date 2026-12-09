import type { CoreDeps } from "./context.js";
import { normalizeBatchPauseMs, purgeCutoff, waitForBatchPause } from "../domain/retention.js";

export interface PurgeReport {
  /** Outbox rows whose PII was redacted (or deleted if redactOnPurge=false). */
  readonly operationalProcessed: number;
  /** Inbox envelopes replaced with a redacted seal. */
  readonly inboxRedacted: number;
  /** Audit rows deleted. */
  readonly auditDeleted: number;
  readonly redacted: boolean;
}

/**
 * PurgeRetention — the executor of the data-minimization policy (TDR §3.9, §5.5).
 *
 * Safety properties baked in here:
 *   - Selects terminal rows older than the operational TTL and past the
 *     webhook window (`purgeCutoff`). The purge write repeats that predicate
 *     against the cutoff computed for this cycle.
 *   - Calls `redactBatchIfEligible` or `deleteBatchIfEligible`. A repository
 *     that does not implement both throws here, before any id-only write.
 *   - Default action is REDACTION (wipe PII, keep audit metadata), not deletion.
   *   - Works in batches. After a full outbox, inbox, or audit batch it waits
   *     `batchPauseMs`. An empty batch ends the loop. A short batch does not wait.
 *   - Logs counts per cycle so operators can detect "stopped cleaning" and
 *     "cleaning too much".
 */
export class PurgeRetention {
  constructor(private readonly deps: CoreDeps) {}

  async execute(): Promise<PurgeReport> {
    const { deps } = this;
    return deps.telemetry.span("outpost.retention.purge", {}, async () => {
      const now = deps.clock.now();
      const policy = deps.config.retention;
      const cutoff = purgeCutoff(policy, now);
      const pauseMs = normalizeBatchPauseMs(policy.batchPauseMs);

      const redactEligible = deps.outbox.redactBatchIfEligible;
      const deleteEligible = deps.outbox.deleteBatchIfEligible;
      if (typeof redactEligible !== "function" || typeof deleteEligible !== "function") {
        throw new Error(
          "OutboxRepository must implement redactBatchIfEligible and deleteBatchIfEligible. Retention throws before it writes and does not call redactBatch or deleteBatch.",
        );
      }
      const inboxRepository = deps.agentActions?.repository;
      if (inboxRepository && typeof inboxRepository.redactExpiredInbox !== "function") {
        throw new Error(
          "AgentActionRepository must implement redactExpiredInbox. Retention throws before it writes.",
        );
      }

      // 1. Operational data: redact or delete rows that still match the select.
      let operationalProcessed = 0;
      for (;;) {
        const batch = await deps.outbox.claimTerminalForPurge(cutoff, policy.batchSize);
        if (batch.length === 0) break;
        const ids = batch.map((m) => m.id);
        const count = policy.redactOnPurge
          ? await redactEligible.call(deps.outbox, ids, cutoff)
          : await deleteEligible.call(deps.outbox, ids, cutoff);
        operationalProcessed += count;

        await deps.audit.append({
          messageId: null,
          eventType: policy.redactOnPurge ? "redacted" : "purged",
          actor: "system:retention",
          detail: { count, cutoff: cutoff.toISOString() },
        });
        // A short batch means this claim already drained the eligible rows.
        if (batch.length < policy.batchSize) break;
        await waitForBatchPause(pauseMs);
      }

      // 2. Webhook rows of every disposition, using the same cutoff. A repository
      // without deleteOlderThan keeps its webhook rows; outbox purge still runs.
      const deleteWebhooks = deps.webhookEvents.deleteOlderThan;
      const webhooksDeleted =
        typeof deleteWebhooks === "function"
          ? await deleteWebhooks.call(deps.webhookEvents, cutoff)
          : 0;

      // 3. Inbox envelopes whose stored expiry has passed. The row remains.
      let inboxRedacted = 0;
      if (inboxRepository) {
        for (;;) {
          const count = await inboxRepository.redactExpiredInbox(now, policy.batchSize);
          if (count === 0) break;
          inboxRedacted += count;
          if (count < policy.batchSize) break;
          await waitForBatchPause(pauseMs);
        }
      }

      // 4. Audit data: independent, longer TTL.
      const auditCutoff = new Date(now.getTime() - policy.auditTtlDays * 24 * 60 * 60 * 1000);
      const auditDeleted = await deps.audit.purgeOlderThan(auditCutoff, policy.batchSize, pauseMs);

      deps.telemetry.gauge("outpost.retention.operational_processed", operationalProcessed);
      deps.telemetry.gauge("outpost.retention.inbox_redacted", inboxRedacted);
      deps.telemetry.gauge("outpost.retention.audit_deleted", auditDeleted);
      deps.logger.log("info", "retention cycle complete", {
        operationalProcessed,
        inboxRedacted,
        auditDeleted,
        webhooksDeleted,
        redacted: policy.redactOnPurge,
      });

      return { operationalProcessed, inboxRedacted, auditDeleted, redacted: policy.redactOnPurge };
    });
  }
}
