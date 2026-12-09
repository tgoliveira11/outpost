import type { CoreDeps } from "./context.js";
import type { Message, MessageBody, DispatchableMessage } from "../domain/message.js";
import { ML_KEM_768_SUITE } from "../domain/post-quantum.js";
import type { MessageStatePatch, SendingClaim } from "../ports/repositories.js";
import type { AgentActionDispatchGuard } from "../ports/agent-actions.js";
import { classifyProviderFailure } from "../domain/provider-failure.js";
import {
  MANAGED_EMAIL_METADATA_KEY,
  isCanonicalManagedEmailBinding,
  readManagedEmailActionId,
} from "../domain/agent-action.js";
import { evaluateManagedEmailDispatch, type ManagedEmailEffect } from "./agent-actions.js";
import { IngestWebhook } from "./ingest-webhook.js";
import { isExhausted, backoffMs } from "./pipeline/retry-policy.js";
import { validateRecipient, MxCache, extractDomain } from "./pipeline/domain-validation.js";
import { sanitizeRecipient, sanitizeSubject, assertBodyWithinLimits } from "./pipeline/sanitize.js";

function isUncertainProceed(
  decision: ManagedEmailEffect | undefined,
): decision is { readonly effect: "proceed"; readonly uncertain: true } {
  return decision !== undefined && decision.effect === "proceed" && decision.uncertain;
}

function isCertainProceed(
  decision: ManagedEmailEffect | undefined,
): decision is { readonly effect: "proceed"; readonly uncertain: false } {
  return decision !== undefined && decision.effect === "proceed" && !decision.uncertain;
}

/** Provider text when the thrown value carries a string `message`; otherwise `String(err)`. */
function failureReason(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(err);
}

/**
 * A body sealed with the ML-KEM suite never surfaces a parser message.
 * Older algorithms keep the error they already threw.
 */
function parseOpenedBody(bodyJson: string, alg: string): MessageBody {
  try {
    return JSON.parse(bodyJson) as MessageBody;
  } catch (err) {
    if (alg === ML_KEM_768_SUITE) {
      throw new Error("ml-kem-768 open failed");
    }
    throw err;
  }
}

export type DispatchOutcome =
  | { kind: "sent"; providerMessageId: string }
  | { kind: "retry"; nextAttemptAt: Date }
  | { kind: "rate_limited"; nextAttemptAt: Date }
  | { kind: "failed"; reason: string }
  | { kind: "skipped"; reason: string };

/**
 * DispatchMessage — processes ONE message already claimed (state `sending`) by
 * the send worker. Implements the outbound pipeline (TDR §3.2):
 *
 *   1. Claim fence                (still `sending` at the claimed `updatedAt`)
 *      then `dispatch_started`. A failed append does not stop the send.
 *   2. Suppression check          (stored HMAC, before decrypt)
 *   3. Decrypt PII                (READ-side encryptor, only here)
 *   4. Recipient, subject, size   (HTML sanitization already ran at enqueue)
 *   5. Domain validation          (syntax + cached MX)
 *   6. Rate limiting              (global / provider / domain)
 *   7. Dispatch                   (provider.send)
 *   8. State transition + audit
 *
 * Suppression is checked on the stored HMAC before decrypt. A listed
 * recipient moves `sending` → `suppressed` and is never opened or sent.
 * Decryption happens as late as possible — immediately before dispatch — so
 * plaintext never lives in the queue (TDR §5.4).
 */
export class DispatchMessage {
  private readonly mxCache: MxCache;
  private readonly webhooks: IngestWebhook;

  constructor(private readonly deps: CoreDeps) {
    this.mxCache = new MxCache(deps.config.domainValidation.mxCacheTtlMs ?? 3_600_000);
    this.webhooks = new IngestWebhook(deps);
  }

  async execute(message: Message): Promise<DispatchOutcome> {
    const claim: SendingClaim = { updatedAt: new Date(message.updatedAt.getTime()) };
    if (!this.deps.outbox.updateStateWhileSending) {
      throw new Error("OutboxRepository.updateStateWhileSending is required to dispatch");
    }
    const { deps } = this;
    return deps.telemetry.span(
      "outpost.dispatch",
      { messageId: message.id, provider: message.provider },
      async () => {
        // 1. State guard — only act on a message we still own in `sending`.
        // The claim token is the updatedAt from the argument, not this reread.
        const fresh = await deps.outbox.findById(message.id);
        if (!fresh || fresh.state !== "sending") {
          return { kind: "skipped", reason: "no longer in sending state" };
        }

        try {
          await deps.audit.append({
            messageId: fresh.id,
            eventType: "dispatch_started",
            actor: "system:dispatch",
            detail: { provider: fresh.provider },
          });
        } catch (err) {
          this.logWrite("dispatch_started audit failed; dispatch continues", fresh.id, err);
        }

        // 2. Suppression on the stored HMAC, before decrypt or the provider.
        let listed: boolean;
        try {
          listed = await deps.suppressions.isSuppressed(fresh.recipientHmac);
        } catch (err) {
          return this.handleError(fresh, claim, err);
        }
        if (listed) return this.suppressListed(fresh, claim);

        const provider = deps.providers.get(fresh.provider);
        const managedMarker = fresh.metadata[MANAGED_EMAIL_METADATA_KEY];
        const managedActionId = readManagedEmailActionId(fresh.metadata);
        if (managedMarker !== undefined && !managedActionId) {
          return this.fail(fresh, claim, "managed email dispatch is not configured");
        }
        let boundActionId: string | null = null;
        let boundGuard: AgentActionDispatchGuard | null = null;
        if (managedActionId) {
          const repository = deps.agentActions?.repository;
          const bound = repository ? await repository.findById(managedActionId) : null;
          if (!bound?.canonicalKey || !isCanonicalManagedEmailBinding(bound, fresh.id)) {
            return this.fail(fresh, claim, "managed email is not bound");
          }
          boundActionId = bound.id;
          boundGuard = {
            messageId: fresh.id,
            canonicalKey: bound.canonicalKey,
            states: ["queued", "unavailable"],
          };
        }
        if (boundActionId && boundGuard && !provider) {
          await this.markManaged(boundActionId, "refused", boundGuard);
          return this.fail(fresh, claim, "managed email dispatch is not configured");
        }
        if (!provider) {
          return this.fail(fresh, claim, `No provider registered for "${fresh.provider}"`);
        }

        let receipt: { providerMessageId: string };
        let managedDecision: ManagedEmailEffect | undefined;
        try {
          // 3. Decrypt (read-side) -----------------------------------------
          const to = await deps.openEncryptor.open(fresh.recipientSealed, {
            messageId: fresh.id,
            column: "recipient",
          });
          const bodyJson = await deps.openEncryptor.open(fresh.bodySealed, {
            messageId: fresh.id,
            column: "body",
          });
          const body = parseOpenedBody(bodyJson, fresh.bodySealed.alg);

          // 4. Recipient, subject, and body size --------------------------
          const cleanTo = sanitizeRecipient(to, deps.config.sanitize);
          const cleanSubject = sanitizeSubject(fresh.subject, deps.config.sanitize);
          assertBodyWithinLimits(body, deps.config.sanitize);

          // 5. Domain validation -------------------------------------------
          await validateRecipient(cleanTo, deps.config.domainValidation, {
            mxResolver: deps.mxResolver,
            mxCache: this.mxCache,
            nowMs: deps.clock.now().getTime(),
          });

          // 6. Rate limiting ------------------------------------------------
          const limited = await this.checkRateLimits(fresh.provider, cleanTo);
          if (limited) {
            return this.requeueRateLimited(fresh, claim);
          }

          if (boundActionId) {
            managedDecision = await evaluateManagedEmailDispatch({
              repository: deps.agentActions?.repository,
              reauthorize: deps.agentActions?.reauthorize,
              idempotentAcceptance: provider.idempotentAcceptance === true,
              idempotencyWindowMs: provider.idempotencyWindowMs,
              now: deps.clock.now(),
              outboxMessageId: fresh.id,
              actionId: boundActionId,
            });
            if (managedDecision.effect === "unbound") {
              return this.fail(fresh, claim, "managed email is not bound");
            }
            if (managedDecision.effect !== "proceed") {
              return this.finishManaged(fresh, claim, managedDecision);
            }
          }

          // 7. Dispatch -----------------------------------------------------
          const dispatchable: DispatchableMessage = {
            id: fresh.id,
            to: cleanTo,
            subject: cleanSubject,
            body,
            headers: this.buildHeaders(),
            metadata: fresh.metadata,
          };
          receipt = await provider.send(dispatchable);
        } catch (err) {
          if (boundActionId && isUncertainProceed(managedDecision)) {
            return this.fail(fresh, claim, "acceptance_ambiguous");
          }
          if (boundActionId && boundGuard && !managedDecision) {
            await this.markManaged(boundActionId, "unavailable", boundGuard);
            return this.handleError(fresh, claim, err);
          }
          const outcome = await this.handleError(fresh, claim, err);
          if (boundActionId && boundGuard && isCertainProceed(managedDecision) && outcome.kind !== "skipped") {
            await this.markManaged(
              boundActionId,
              outcome.kind === "failed" ? "failed" : "unavailable",
              boundGuard,
            );
          }
          return outcome;
        }

        // 8. Transition to `sent`. A lost claim or a later audit failure
        // must not classify the provider accept as a retry. Pending webhooks
        // for this provider id are applied after the accept audit attempt.
        const wrote = await this.commitWhileSending(
          fresh.id,
          {
            state: "sent",
            providerMessageId: receipt.providerMessageId,
            lastError: null,
          },
          claim,
          true,
        );
        if (!wrote) return { kind: "skipped", reason: "claim lost" };
        if (boundActionId && boundGuard) {
          await this.markManaged(boundActionId, "accepted", boundGuard);
        }

        try {
          await deps.audit.append({
            messageId: fresh.id,
            eventType: "dispatch_accepted",
            actor: `provider:${fresh.provider}`,
            detail: { providerMessageId: receipt.providerMessageId },
          });
        } catch (err) {
          this.logWrite("dispatch audit failed after sent; message stays sent", fresh.id, err);
        }
        try {
          await this.webhooks.applyPending(receipt.providerMessageId);
        } catch (err) {
          this.logWrite("pending webhook apply failed after sent; message stays sent", fresh.id, err);
        }
        deps.telemetry.counter("outpost.dispatch.sent", 1, { provider: fresh.provider });
        return { kind: "sent", providerMessageId: receipt.providerMessageId };
      },
    );
  }

  /** Outbox transition for a managed decision that must not call the provider. */
  private finishManaged(
    message: Message,
    claim: SendingClaim,
    decision: ManagedEmailEffect,
  ): Promise<DispatchOutcome> {
    if (decision.effect === "unbound") {
      return this.fail(message, claim, "managed email is not bound");
    }
    if (decision.effect === "unavailable") {
      return this.handleError(message, claim, new Error("agent_action_unavailable"));
    }
    if (decision.effect === "stop") {
      return this.fail(message, claim, decision.reason);
    }
    return this.fail(message, claim, "agent_action_refused");
  }

  private async markManaged(
    actionId: string,
    state: "refused" | "unavailable" | "failed" | "accepted",
    guard: AgentActionDispatchGuard,
  ): Promise<void> {
    const repository = this.deps.agentActions?.repository;
    if (!repository) return;
    const states =
      state === "accepted"
        ? (["queued", "unavailable", "ambiguous"] as const)
        : (["queued", "unavailable"] as const);
    try {
      await repository.update(actionId, { state }, { ...guard, states });
    } catch (err) {
      this.logWrite("managed email action status was not updated", actionId, err);
    }
  }

  /**
   * Recipient was listed after enqueue. `sending` → `suppressed` on the
   * stored HMAC. Do not decrypt, call the provider, or add a suppression row.
   * A lost claim does not audit. An audit failure leaves the row suppressed.
   */
  private async suppressListed(message: Message, claim: SendingClaim): Promise<DispatchOutcome> {
    const wrote = await this.commitWhileSending(message.id, { state: "suppressed" }, claim);
    if (!wrote) return { kind: "skipped", reason: "claim lost" };

    try {
      await this.deps.audit.append({
        messageId: message.id,
        eventType: "suppressed",
        actor: "system:dispatch",
        detail: { reason: "recipient_on_suppression_list" },
      });
    } catch (err) {
      this.logWrite("dispatch audit failed after suppressed; message stays suppressed", message.id, err);
    }
    return { kind: "skipped", reason: "recipient suppressed" };
  }

  /** Classify a provider or pipeline error and either retry or dead-letter. */
  private async handleError(message: Message, claim: SendingClaim, err: unknown): Promise<DispatchOutcome> {
    const permanent = classifyProviderFailure(err) === "permanent";
    const reason = failureReason(err);

    if (permanent) {
      return this.fail(message, claim, reason);
    }

    // Transient (or unknown → treated as transient). Increment attempts.
    const attempts = message.attempts + 1;
    if (isExhausted(attempts, this.deps.config.retry)) {
      return this.fail(message, claim, `Retries exhausted (${attempts}): ${reason}`, attempts);
    }

    const delay = backoffMs(attempts, this.deps.config.retry, this.deps.random());
    const nextAttemptAt = new Date(this.deps.clock.now().getTime() + delay);
    const wrote = await this.commitWhileSending(
      message.id,
      { state: "queued", attempts, nextAttemptAt, lastError: reason, providerMessageId: null },
      claim,
    );
    if (!wrote) return { kind: "skipped", reason: "claim lost" };

    try {
      await this.deps.audit.append({
        messageId: message.id,
        eventType: "retry_scheduled",
        actor: `provider:${message.provider}`,
        detail: { attempts, nextAttemptAt: nextAttemptAt.toISOString(), reason },
      });
    } catch (auditErr) {
      this.logWrite("retry audit failed after requeue", message.id, auditErr);
    }
    this.deps.telemetry.counter("outpost.dispatch.retry", 1, { provider: message.provider });
    return { kind: "retry", nextAttemptAt };
  }

  /** Move to `failed` (terminal) and record in the Dead Letter Queue. */
  private async fail(
    message: Message,
    claim: SendingClaim,
    reason: string,
    attempts?: number,
  ): Promise<DispatchOutcome> {
    const wrote = await this.commitWhileSending(
      message.id,
      { state: "failed", attempts: attempts ?? message.attempts, lastError: reason },
      claim,
    );
    if (!wrote) return { kind: "skipped", reason: "claim lost" };

    try {
      await this.deps.audit.append({
        messageId: message.id,
        eventType: "dead_lettered",
        actor: `provider:${message.provider}`,
        detail: { reason },
      });
    } catch (auditErr) {
      this.logWrite("dead-letter audit failed after failed", message.id, auditErr);
    }
    this.deps.telemetry.counter("outpost.dispatch.failed", 1, { provider: message.provider });
    return { kind: "failed", reason };
  }

  /** Re-queue without counting a failed attempt; short, jittered backoff. */
  private async requeueRateLimited(message: Message, claim: SendingClaim): Promise<DispatchOutcome> {
    const delay = 1_000 + Math.floor(this.deps.random() * 4_000); // 1–5s
    const nextAttemptAt = new Date(this.deps.clock.now().getTime() + delay);
    const wrote = await this.commitWhileSending(
      message.id,
      { state: "queued", nextAttemptAt, providerMessageId: null },
      claim,
    );
    if (!wrote) return { kind: "skipped", reason: "claim lost" };
    this.deps.telemetry.counter("outpost.dispatch.rate_limited", 1, { provider: message.provider });
    return { kind: "rate_limited", nextAttemptAt };
  }

  /**
   * Fence write. `false` means the claim no longer owns the row, or the driver
   * threw. Neither path is a provider retry. When the provider may already
   * have accepted, the log says so and the caller leaves the row alone.
   */
  private async commitWhileSending(
    id: string,
    patch: MessageStatePatch,
    claim: SendingClaim,
    providerMayHaveAccepted = false,
  ): Promise<boolean> {
    const write = this.deps.outbox.updateStateWhileSending;
    if (!write) {
      throw new Error("OutboxRepository.updateStateWhileSending is required to dispatch");
    }
    try {
      const wrote = await write.call(this.deps.outbox, id, patch, claim);
      if (!wrote && providerMayHaveAccepted) {
        this.deps.logger.log(
          "error",
          "provider may already have accepted; claim lost and the row was left unchanged",
          { messageId: id },
        );
      }
      return wrote;
    } catch (err) {
      this.logWrite(
        providerMayHaveAccepted
          ? "provider may already have accepted; state write failed and the row was left unchanged"
          : "dispatch state write failed and the row was left unchanged",
        id,
        err,
      );
      return false;
    }
  }

  private logWrite(message: string, messageId: string, err: unknown): void {
    this.deps.logger.log("error", message, {
      messageId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  private async checkRateLimits(provider: string, to: string): Promise<boolean> {
    const scopes = [
      { kind: "global" as const },
      { kind: "provider" as const, key: provider },
      { kind: "recipientDomain" as const, key: extractDomain(to) },
    ];
    if (this.deps.rateLimiter.acquireAll) {
      return !(await this.deps.rateLimiter.acquireAll(scopes));
    }
    const results = await Promise.all(scopes.map((scope) => this.deps.rateLimiter.acquire(scope)));
    return results.some((ok) => ok === false);
  }

  /** No headers are added. List-Unsubscribe is not set. */
  private buildHeaders(): Record<string, string> {
    return {};
  }
}
