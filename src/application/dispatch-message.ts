import type { CoreDeps } from "./context.js";
import type { Message, MessageBody, DispatchableMessage } from "../domain/message.js";
import type { MessageStatePatch, SendingClaim } from "../ports/repositories.js";
import { classifyProviderFailure } from "../domain/provider-failure.js";
import { isExhausted, backoffMs } from "./pipeline/retry-policy.js";
import { validateRecipient, MxCache, extractDomain } from "./pipeline/domain-validation.js";
import { sanitizeRecipient, sanitizeSubject, assertBodyWithinLimits } from "./pipeline/sanitize.js";

/** Provider text when the thrown value carries a string `message`; otherwise `String(err)`. */
function failureReason(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(err);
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
 *   1. Idempotency / state guard  (no double-send under concurrency)
 *   2. Decrypt PII                (READ-side encryptor, only here)
 *   3. Re-sanitize decrypted data (defense in depth)
 *   4. Domain validation          (syntax + cached MX)
 *   5. Rate limiting              (global / provider / domain)
 *   6. Dispatch                   (provider.send)
 *   7. State transition + audit
 *
 * Decryption happens as late as possible — immediately before dispatch — so
 * plaintext never lives in the queue (TDR §5.4).
 */
export class DispatchMessage {
  private readonly mxCache: MxCache;

  constructor(private readonly deps: CoreDeps) {
    this.mxCache = new MxCache(deps.config.domainValidation.mxCacheTtlMs ?? 3_600_000);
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

        const provider = deps.providers.get(fresh.provider);
        if (!provider) {
          return this.fail(fresh, claim, `No provider registered for "${fresh.provider}"`);
        }

        let receipt: { providerMessageId: string };
        try {
          // 2. Decrypt (read-side) -----------------------------------------
          const to = await deps.openEncryptor.open(fresh.recipientSealed);
          const bodyJson = await deps.openEncryptor.open(fresh.bodySealed);
          const body = JSON.parse(bodyJson) as MessageBody;

          // 3. Re-sanitize decrypted values --------------------------------
          const cleanTo = sanitizeRecipient(to, deps.config.sanitize);
          const cleanSubject = sanitizeSubject(fresh.subject, deps.config.sanitize);
          assertBodyWithinLimits(body, deps.config.sanitize);

          // 4. Domain validation -------------------------------------------
          await validateRecipient(cleanTo, deps.config.domainValidation, {
            mxResolver: deps.mxResolver,
            mxCache: this.mxCache,
            nowMs: deps.clock.now().getTime(),
          });

          // 5. Rate limiting ------------------------------------------------
          const limited = await this.checkRateLimits(fresh.provider, cleanTo);
          if (limited) {
            return this.requeueRateLimited(fresh, claim);
          }

          // 6. Dispatch -----------------------------------------------------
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
          return this.handleError(fresh, claim, err);
        }

        // 7. Transition to `sent`. A lost claim or a later audit failure
        // must not classify the provider accept as a retry.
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
        deps.telemetry.counter("outpost.dispatch.sent", 1, { provider: fresh.provider });
        return { kind: "sent", providerMessageId: receipt.providerMessageId };
      },
    );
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
      { state: "queued", attempts, nextAttemptAt, lastError: reason },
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
    const wrote = await this.commitWhileSending(message.id, { state: "queued", nextAttemptAt }, claim);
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
    const checks = [
      this.deps.rateLimiter.acquire({ kind: "global" }),
      this.deps.rateLimiter.acquire({ kind: "provider", key: provider }),
      this.deps.rateLimiter.acquire({ kind: "recipientDomain", key: extractDomain(to) }),
    ];
    const results = await Promise.all(checks);
    return results.some((ok) => ok === false);
  }

  /** List-Unsubscribe and other always-on headers (TDR §3.11). */
  private buildHeaders(): Record<string, string> {
    // Transactional messages still benefit from List-Unsubscribe hygiene.
    // Consumers can extend via provider config; kept minimal here.
    return {};
  }
}
