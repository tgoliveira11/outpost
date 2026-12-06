import type { CoreDeps } from "./context.js";
import type { RawWebhook } from "../ports/email-provider.js";
import type { Message } from "../domain/message.js";
import type { WebhookEvent } from "../domain/webhook.js";
import type { AuditEventType } from "../domain/audit.js";
import type { WebhookDisposition, WebhookIdentityQuery } from "../ports/repositories.js";
import { webhookToState } from "../domain/webhook.js";
import { canTransition, shouldSuppressOn } from "../domain/lifecycle.js";
import { WebhookVerificationError } from "../domain/errors.js";

/** Absolute skew against the clock. Exactly this many milliseconds is fresh. */
const WEBHOOK_FRESHNESS_WINDOW_MS = 300_000;

export interface IngestWebhookResult {
  readonly accepted: boolean;
  /** Absent when a signed event has no lifecycle effect. */
  readonly eventType?: WebhookEvent["type"];
  readonly messageId: string | null;
  /** Why a verified event did not change state (e.g. unknown message). */
  readonly note?: string;
}

interface AppliedEffect {
  readonly disposition: WebhookDisposition;
  readonly result: IngestWebhookResult;
}

/**
 * IngestWebhook — verify a provider webhook and apply its effect (TDR §3.5).
 *
 *   1. Verify the signature. A bad signature throws `WebhookVerificationError`.
 *      `null` is a signed event with no lifecycle effect: return immediately.
 *   2. Reject a lifecycle timestamp outside five minutes. Nothing is stored
 *      or audited.
 *   3. Identity dedupe, when the repository implements `findByIdentity`.
 *   4. Correlate by `providerMessageId`.
 *   5. Apply the effect, then store the row with its disposition.
 *
 * No matching outbox row is stored as `pending` and applied later by
 * `applyPending`, without a second freshness check. `opened` audits once and
 * does not change state. Suppression runs only with a committed hard bounce
 * or complaint. Missing optional repository methods skip dedupe and pending
 * apply; transition, suppression, and audit gates still run.
 *
 * Webhook endpoints are not API-key authenticated. Trust is the signature.
 */
export class IngestWebhook {
  constructor(private readonly deps: CoreDeps) {}

  async execute(providerName: string, raw: RawWebhook): Promise<IngestWebhookResult> {
    const { deps } = this;
    const provider = deps.providers.get(providerName);
    if (!provider) {
      throw new WebhookVerificationError(`Unknown provider "${providerName}"`);
    }

    return deps.telemetry.span("outpost.webhook.ingest", { provider: providerName }, async () => {
      const event = await provider.verifyWebhook(raw);
      if (!event) {
        return { accepted: true, messageId: null, note: "ignored" };
      }
      this.assertFresh(event);

      const duplicate = await deps.webhookEvents.findByIdentity?.(identityQuery(event));
      if (duplicate) return this.duplicateResult(event);

      const message = await deps.outbox.findByProviderMessageId(event.providerMessageId);
      if (!message) {
        // A new provider event id is its own delivery. The legacy match is only
        // for a redelivery that still has no id.
        const settled = event.providerEventId
          ? null
          : await deps.webhookEvents.findByIdentity?.({
              match: "settledWithoutEventId",
              provider: event.provider,
              providerMessageId: event.providerMessageId,
              type: event.type,
            });
        if (settled) {
          return {
            accepted: true,
            eventType: event.type,
            messageId: null,
            note: "duplicate provider event",
          };
        }
        await this.store(event, "pending", providerName);
        return {
          accepted: true,
          eventType: event.type,
          messageId: null,
          note: "no matching message for providerMessageId",
        };
      }

      const effect = await this.applyEffects(event, message);
      await this.store(event, effect.disposition, providerName);
      return effect.result;
    });
  }

  /**
   * Apply pending rows for a provider message id, oldest `receivedAt` first.
   * No freshness check. Skips the call when the repository has no list method.
   * Does not store another row or increment `outpost.webhook.received`.
   */
  async applyPending(providerMessageId: string): Promise<void> {
    const list = this.deps.webhookEvents.listPendingByProviderMessageId;
    if (!list) return;

    const rows = await list.call(this.deps.webhookEvents, providerMessageId);
    const ordered = [...rows].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
    for (const row of ordered) {
      if (row.disposition !== "pending") continue;
      const message = await this.deps.outbox.findByProviderMessageId(providerMessageId);
      if (!message) continue;
      const effect = await this.applyEffects(row.event, message);
      await this.deps.webhookEvents.setDisposition?.(row.id, effect.disposition);
    }
  }

  /** `verifiedAt` wins. Otherwise `occurredAt`. Neither present: do not reject. */
  private assertFresh(event: WebhookEvent): void {
    const timestamp = event.verifiedAt !== undefined ? event.verifiedAt : event.occurredAt;
    if (timestamp === undefined) return;
    const skew = Math.abs(this.deps.clock.now().getTime() - timestamp.getTime());
    if (skew > WEBHOOK_FRESHNESS_WINDOW_MS) {
      throw new WebhookVerificationError("Webhook timestamp is stale");
    }
  }

  private async duplicateResult(event: WebhookEvent): Promise<IngestWebhookResult> {
    const message = await this.deps.outbox.findByProviderMessageId(event.providerMessageId);
    return {
      accepted: true,
      eventType: event.type,
      messageId: message?.id ?? null,
      note: "duplicate provider event",
    };
  }

  /**
   * State change, suppression, and one audit. Disposition is the caller's
   * to persist: `applied` after a committed effect, `rejected` when the
   * transition is not allowed.
   */
  private async applyEffects(event: WebhookEvent, message: Message): Promise<AppliedEffect> {
    const target = webhookToState(event.type);
    if (target === null) {
      await this.appendAudit(event, message.id);
      return {
        disposition: "applied",
        result: { accepted: true, eventType: event.type, messageId: message.id },
      };
    }

    if (!canTransition(message.state, target)) {
      return {
        disposition: "rejected",
        result: {
          accepted: true,
          eventType: event.type,
          messageId: message.id,
          note: "transition rejected",
        },
      };
    }

    await this.deps.outbox.updateState(message.id, { state: target });
    if (shouldSuppressOn(target) && this.isSuppressable(event)) {
      const reason = target === "bounced" ? "hard_bounce" : "complaint";
      const already = await this.deps.suppressions.get(message.recipientHmac);
      await this.deps.suppressions.add({
        recipientHmac: message.recipientHmac,
        reason,
        createdBy: `provider:${event.provider}`,
        note: `webhook ${event.type}`,
      });
      if (!already) {
        this.deps.telemetry.counter("outpost.suppression.added", 1, { reason });
      }
    }
    await this.appendAudit(event, message.id);
    return {
      disposition: "applied",
      result: { accepted: true, eventType: event.type, messageId: message.id },
    };
  }

  private async store(
    event: WebhookEvent,
    disposition: WebhookDisposition,
    providerName: string,
  ): Promise<void> {
    await this.deps.webhookEvents.record(event, { disposition });
    this.deps.telemetry.counter("outpost.webhook.received", 1, {
      provider: providerName,
      type: event.type,
    });
  }

  private async appendAudit(event: WebhookEvent, messageId: string): Promise<void> {
    const detail: Record<string, unknown> = {
      type: event.type,
      occurredAt: event.occurredAt?.toISOString() ?? null,
    };
    if (event.providerEventId) detail.providerEventId = event.providerEventId;
    await this.deps.audit.append({
      messageId,
      eventType: this.auditType(event.type),
      actor: `provider:${event.provider}`,
      detail,
    });
  }

  /** A soft bounce must not suppress; only hard bounces and complaints do. */
  private isSuppressable(event: WebhookEvent): boolean {
    if (event.type === "complained") return true;
    if (event.type === "bounced") return event.isHardBounce !== false;
    return false;
  }

  private auditType(type: WebhookEvent["type"]): AuditEventType {
    switch (type) {
      case "delivered":
        return "webhook_delivered";
      case "bounced":
        return "webhook_bounced";
      case "complained":
        return "webhook_complained";
      case "opened":
        return "webhook_opened";
      case "failed":
        return "dispatch_failed";
    }
  }
}

function identityQuery(event: WebhookEvent): WebhookIdentityQuery {
  if (event.providerEventId) {
    return {
      match: "providerEvent",
      provider: event.provider,
      providerEventId: event.providerEventId,
    };
  }
  return {
    match: "providerMessage",
    provider: event.provider,
    providerMessageId: event.providerMessageId,
    type: event.type,
    occurredAt: event.occurredAt ?? null,
  };
}
