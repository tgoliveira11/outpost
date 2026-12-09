import type { EmailProvider, ProviderReceipt, RawWebhook } from "../../ports/email-provider.js";
import type { DispatchableMessage } from "../../domain/message.js";
import type { WebhookEvent, WebhookEventType } from "../../domain/webhook.js";
import { ProviderError, WebhookVerificationError } from "../../domain/errors.js";

export interface SentRecord {
  readonly providerMessageId: string;
  readonly message: DispatchableMessage;
}

/**
 * In-memory fake provider for tests and CI (TDR §3.8). Substitutable for any
 * real provider (Liskov): same interface, same error contract.
 *
 * - Records every accepted send in `sent` for assertions.
 * - `failNext("transient"|"permanent")` queues a one-shot failure to exercise
 *   the retry / dead-letter paths.
 * - `verifyWebhook` accepts an UNSIGNED JSON body of shape
 *   `{ type, providerMessageId, recipient?, isHardBounce?, id?, occurredAt? }`.
 *   `id` (string) becomes `providerEventId`. `occurredAt` is an ISO string or
 *   a number of milliseconds. Missing both stays valid. Never use this
 *   provider in prod.
 */
export class FakeEmailProvider implements EmailProvider {
  readonly name: string;
  /** Tests opt in. Absent or false means managed acceptance is uncertain. */
  idempotentAcceptance = false;
  /** When set with `idempotentAcceptance`, replay stays inside this window. */
  idempotencyWindowMs?: number;
  readonly sent: SentRecord[] = [];
  private failures: Array<"transient" | "permanent"> = [];
  private counter = 0;

  constructor(name = "fake") {
    this.name = name;
  }

  failNext(kind: "transient" | "permanent" = "transient"): void {
    this.failures.push(kind);
  }

  async send(msg: DispatchableMessage): Promise<ProviderReceipt> {
    const failure = this.failures.shift();
    if (failure === "transient") throw ProviderError.transient("fake transient failure");
    if (failure === "permanent") throw ProviderError.permanent("fake permanent failure");

    const providerMessageId = `fake-${++this.counter}`;
    this.sent.push({ providerMessageId, message: msg });
    return { providerMessageId, acceptedAt: new Date(0) };
  }

  async verifyWebhook(req: RawWebhook): Promise<WebhookEvent> {
    let parsed: any;
    try {
      parsed = JSON.parse(req.rawBody);
    } catch {
      throw new WebhookVerificationError("fake webhook body is not valid JSON");
    }
    if (!parsed?.type || !parsed?.providerMessageId) {
      throw new WebhookVerificationError("fake webhook missing type/providerMessageId");
    }
    const providerEventId = fakeProviderEventId(parsed.id);
    const occurredAt = fakeOccurredAt(parsed.occurredAt);
    return {
      provider: this.name,
      type: parsed.type as WebhookEventType,
      providerMessageId: String(parsed.providerMessageId),
      recipient: parsed.recipient,
      isHardBounce: parsed.isHardBounce,
      ...(providerEventId !== undefined ? { providerEventId } : {}),
      ...(occurredAt !== undefined ? { occurredAt } : {}),
      raw: parsed,
    };
  }
}

function fakeProviderEventId(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new WebhookVerificationError("fake webhook id must be a string");
  }
  return value;
}

/** ISO string or unix milliseconds. Absent stays absent. */
function fakeOccurredAt(value: unknown): Date | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new WebhookVerificationError("fake webhook occurredAt is invalid");
    }
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) {
      throw new WebhookVerificationError("fake webhook occurredAt is invalid");
    }
    return at;
  }
  if (typeof value === "string") {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) {
      throw new WebhookVerificationError("fake webhook occurredAt is invalid");
    }
    return at;
  }
  throw new WebhookVerificationError("fake webhook occurredAt is invalid");
}
