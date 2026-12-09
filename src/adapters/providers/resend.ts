import { createHmac, timingSafeEqual } from "node:crypto";
import type { EmailProvider, ProviderReceipt, RawWebhook } from "../../ports/email-provider.js";
import type { DispatchableMessage } from "../../domain/message.js";
import type { WebhookEvent, WebhookEventType } from "../../domain/webhook.js";
import { ProviderError, WebhookVerificationError } from "../../domain/errors.js";

export interface ResendProviderOptions {
  readonly name?: string;
  readonly apiKey: string;
  /** Default From address (must be a verified Resend domain). */
  readonly from: string;
  /**
   * Webhook signing secret from the Resend dashboard (Svix `whsec_...`).
   * Required to ingest delivery/bounce/complaint webhooks securely.
   */
  readonly webhookSecret?: string;
  /** Override for testing. */
  readonly baseUrl?: string;
}

/**
 * Resend provider (TDR §3.8, recommended first production provider). Uses the
 * global `fetch` (Node 18+) — no SDK dependency. Webhooks are verified with
 * Resend's Svix signature scheme before being trusted (TDR §5.2).
 */
/**
 * Resend documents that `Idempotency-Key` is honored for 24 hours.
 * One hour of margin keeps a replay inside that guarantee.
 */
export const RESEND_IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60 * 1000;

export class ResendEmailProvider implements EmailProvider {
  readonly name: string;
  /** Resend receives the message id as `Idempotency-Key`. */
  readonly idempotentAcceptance = true;
  readonly idempotencyWindowMs = RESEND_IDEMPOTENCY_WINDOW_MS;
  private readonly baseUrl: string;

  constructor(private readonly opts: ResendProviderOptions) {
    this.name = opts.name ?? "resend";
    this.baseUrl = opts.baseUrl ?? "https://api.resend.com";
  }

  async send(msg: DispatchableMessage): Promise<ProviderReceipt> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/emails`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          "Content-Type": "application/json",
          // Resend honors an idempotency key — pass the message id for safety.
          "Idempotency-Key": msg.id,
        },
        body: JSON.stringify({
          from: this.opts.from,
          to: msg.to,
          subject: msg.subject,
          html: msg.body.html,
          text: msg.body.text,
          headers: msg.headers,
        }),
      });
    } catch (err) {
      // Network failure → transient.
      throw ProviderError.transient("Resend request failed", { cause: err });
    }

    if (res.ok) {
      const json = (await res.json()) as { id?: string };
      if (!json.id) throw ProviderError.transient("Resend accepted but returned no id");
      return { providerMessageId: json.id };
    }

    const text = await res.text().catch(() => "");
    // 429 and 5xx are retryable; 4xx (bad request, rejected content) are not.
    if (res.status === 429 || res.status >= 500) {
      throw ProviderError.transient(`Resend ${res.status}: ${text}`, {
        providerCode: String(res.status),
      });
    }
    throw ProviderError.permanent(`Resend ${res.status}: ${text}`, {
      providerCode: String(res.status),
    });
  }

  async verifyWebhook(req: RawWebhook): Promise<WebhookEvent | null> {
    if (!this.opts.webhookSecret) {
      throw new WebhookVerificationError("Resend webhookSecret is not configured");
    }
    const signed = verifySvixSignature(req, this.opts.webhookSecret);
    const verifiedAt = unixSecondsToDate(signed.timestamp);

    const payload = JSON.parse(req.rawBody) as {
      type: string;
      created_at?: string;
      data?: { email_id?: string; id?: string; to?: string[]; bounce?: { type?: string } };
    };
    if (isIgnoredResendEvent(payload.type)) return null;
    const type = mapResendEvent(payload.type);
    if (!type) throw new WebhookVerificationError(`Unhandled Resend event "${payload.type}"`);

    const providerMessageId = payload.data?.email_id ?? payload.data?.id;
    if (!providerMessageId) {
      throw new WebhookVerificationError("Resend webhook missing email id");
    }

    return {
      provider: this.name,
      type,
      providerMessageId,
      recipient: payload.data?.to?.[0],
      isHardBounce: type === "bounced" ? payload.data?.bounce?.type !== "Transient" : undefined,
      occurredAt: payload.created_at ? new Date(payload.created_at) : undefined,
      providerEventId: signed.id,
      verifiedAt,
      raw: payload,
    };
  }
}

function isIgnoredResendEvent(type: string): boolean {
  return type === "email.sent" || type === "email.clicked" || type === "email.delivery_delayed";
}

function mapResendEvent(type: string): WebhookEventType | null {
  switch (type) {
    case "email.delivered":
      return "delivered";
    case "email.bounced":
      return "bounced";
    case "email.complained":
      return "complained";
    case "email.opened":
      return "opened";
    case "email.failed":
      return "failed";
    default:
      return null; // email.sent, email.clicked, email.delivery_delayed → ignored
  }
}

/**
 * Unix seconds from `svix-timestamp`. A non-numeric value is rejected after
 * the signature check and is not returned as an event.
 */
function unixSecondsToDate(timestamp: string): Date {
  if (!/^[0-9]+$/.test(timestamp)) {
    throw new WebhookVerificationError("Svix timestamp is not a unix time");
  }
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds)) {
    throw new WebhookVerificationError("Svix timestamp is not a unix time");
  }
  const verifiedAt = new Date(seconds * 1000);
  if (Number.isNaN(verifiedAt.getTime())) {
    throw new WebhookVerificationError("Svix timestamp is not a unix time");
  }
  return verifiedAt;
}

/**
 * Verify a Svix-style signature (Resend's webhook scheme). Signed content is
 * `${id}.${timestamp}.${body}`, HMAC-SHA256 with the base64 secret (after the
 * `whsec_` prefix), compared constant-time against the v1 signatures. A secret
 * that decodes to zero bytes is rejected before the HMAC.
 */
function verifySvixSignature(req: RawWebhook, secret: string): { id: string; timestamp: string } {
  const id = header(req, "svix-id");
  const timestamp = header(req, "svix-timestamp");
  const signatures = header(req, "svix-signature");
  if (!id || !timestamp || !signatures) {
    throw new WebhookVerificationError("Missing Svix signature headers");
  }

  const secretBytes = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (secretBytes.length === 0) {
    throw new WebhookVerificationError("Svix webhook secret decodes to zero bytes");
  }
  const signedContent = `${id}.${timestamp}.${req.rawBody}`;
  const expected = createHmac("sha256", secretBytes).update(signedContent).digest("base64");

  const provided = signatures.split(" ").map((s) => s.split(",", 2)[1] ?? s);
  const ok = provided.some((sig) => {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!ok) throw new WebhookVerificationError("Svix signature mismatch");
  return { id, timestamp };
}

function header(req: RawWebhook, name: string): string | null {
  const v = req.headers[name] ?? req.headers[name.toLowerCase()];
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}
