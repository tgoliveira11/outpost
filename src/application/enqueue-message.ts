import type { CoreDeps } from "./context.js";
import type { Message, MessageBody } from "../domain/message.js";
import { ValidationError } from "../domain/errors.js";
import {
  AGENT_EMAIL_IDEMPOTENCY_PREFIX,
  MANAGED_EMAIL_METADATA_KEY,
  assertManagedActionId,
  assertPublicIdempotencyKey,
  assertPublicMetadata,
  isReservedAgentIdempotencyKey,
  readManagedEmailActionId,
} from "../domain/agent-action.js";
import {
  sanitizeSubject,
  sanitizeRecipient,
  assertBodyWithinLimits,
  stripDangerousHtml,
} from "./pipeline/sanitize.js";
import { validateSyntax } from "./pipeline/domain-validation.js";

/**
 * Input accepted by `outpost.send(...)` and `POST /messages` (TDR §4.3).
 * Either `template` OR (`subject` + `html`/`text`) must be supplied.
 */
export interface EnqueueInput {
  /** Required. Dedupes re-enqueues (TDR §3.1, decision #3). */
  readonly idempotencyKey: string;
  readonly to: string;
  readonly template?: { id: string; version?: number; vars: Record<string, unknown> };
  readonly subject?: string;
  readonly html?: string;
  readonly text?: string;
  /** Override the default provider for this message. */
  readonly provider?: string;
  /** Clear, queryable metadata. Never put PII here. */
  readonly metadata?: Record<string, unknown>;
  /** Phase 2 scheduling; if set, the worker won't claim it until then. */
  readonly scheduledFor?: Date;
}

export interface EnqueueResult {
  readonly id: string;
  readonly state: Message["state"];
  readonly idempotencyKey: string;
  /** True when an existing message was returned (idempotent replay). */
  readonly deduplicated: boolean;
}

/**
 * EnqueueMessage — persist-before-dispatch ingestion (TDR §3.1, decision #1).
 *
 * Order of operations is load-bearing:
 *   1. Validate + sanitize (reject bad input synchronously, before any write).
 *   2. Idempotency guard — return the existing message if the key is known.
 *   3. Suppression check — suppressed recipients are recorded, never dispatched.
 *   4. Seal PII (recipient + body) with the WRITE-side encryptor.
 *   5. Insert as `queued` or `suppressed`. The row exists before anything tries
 *      to send it.
 *   6. Append an `enqueued` or `suppressed` audit event. When the outbox
 *      implements `insertWithEnqueueAudit`, steps 5 and 6 are one write.
 *      When it does not, they stay two steps, and a failed audit append can
 *      leave the row.
 *
 * The send worker (a separate process) picks it up later by polling — the
 * ingestion path NEVER publishes to a queue, avoiding the dual-write hazard
 * (decision #2).
 */
export class EnqueueMessage {
  constructor(private readonly deps: CoreDeps) {}

  async execute(input: EnqueueInput, actor: string): Promise<EnqueueResult> {
    assertPublicMetadata(input.metadata);
    assertPublicIdempotencyKey(input.idempotencyKey);
    return this.persist(input, actor);
  }

  /**
   * Host path for one managed action. Caller metadata still cannot carry the
   * reserved key. This method writes `{ actionId }` itself. Dispatch ignores
   * that marker until the action row names this message and its occurrence.
   */
  async executeForManagedAction(
    input: EnqueueInput,
    actor: string,
    actionId: string,
  ): Promise<EnqueueResult> {
    assertPublicMetadata(input.metadata);
    const boundId = assertManagedActionId(actionId);
    if (
      typeof input.idempotencyKey !== "string" ||
      input.idempotencyKey !== input.idempotencyKey.trim() ||
      !input.idempotencyKey.startsWith(AGENT_EMAIL_IDEMPOTENCY_PREFIX)
    ) {
      throw new ValidationError("managed email idempotency key is required");
    }
    const written = await this.persist(
      {
        ...input,
        metadata: {
          ...(input.metadata ?? {}),
          [MANAGED_EMAIL_METADATA_KEY]: { actionId: boundId },
        },
      },
      actor,
    );
    if (!written.deduplicated) return written;
    const existing = await this.deps.outbox.findById(written.id);
    const sameAction = existing !== null && readManagedEmailActionId(existing.metadata) === boundId;
    const sameClass =
      existing !== null &&
      existing.idempotencyKey === input.idempotencyKey &&
      isReservedAgentIdempotencyKey(existing.idempotencyKey);
    if (!sameAction || !sameClass) {
      throw new ValidationError("managed email idempotency key is already in use");
    }
    return written;
  }

  private async persist(input: EnqueueInput, actor: string): Promise<EnqueueResult> {
    const { deps } = this;
    return deps.telemetry.span("outpost.enqueue", { idempotencyKey: input.idempotencyKey }, async () => {
      if (!input.idempotencyKey || input.idempotencyKey.trim() === "") {
        throw new ValidationError("idempotencyKey is required");
      }

      // 1. Validate + sanitize ----------------------------------------------
      const to = sanitizeRecipient(input.to, deps.config.sanitize);
      validateSyntax(to); // syntax always; MX check happens in the send worker
      const { subject, body } = await this.resolveContent(input);
      const cleanSubject = sanitizeSubject(subject, deps.config.sanitize);
      const cleanBody = this.sanitizeBody(body);
      assertBodyWithinLimits(cleanBody, deps.config.sanitize);

      const recipientHmac = deps.recipientHasher.hash(to);
      const provider = input.provider ?? deps.defaultProvider;

      // 2. Idempotency guard ------------------------------------------------
      const existing = await deps.outbox.findByIdempotencyKey(input.idempotencyKey);
      if (existing) {
        deps.telemetry.counter("outpost.enqueue.deduplicated", 1);
        return {
          id: existing.id,
          state: existing.state,
          idempotencyKey: existing.idempotencyKey,
          deduplicated: true,
        };
      }

      // 3. Suppression check ------------------------------------------------
      const suppressed = await deps.suppressions.isSuppressed(recipientHmac);

      // 4. Seal PII (write-side encryptor) ----------------------------------
      const id = deps.ids.generate();
      const [recipientSealed, bodySealed] = await Promise.all([
        deps.sealEncryptor.seal(to, { messageId: id, column: "recipient" }),
        deps.sealEncryptor.seal(JSON.stringify(cleanBody), { messageId: id, column: "body" }),
      ]);

      const now = deps.clock.now();
      const draft = {
        id,
        idempotencyKey: input.idempotencyKey,
        recipientHmac,
        recipientSealed,
        bodySealed,
        subject: cleanSubject,
        templateId: input.template?.id ?? null,
        templateVersion: input.template?.version ?? null,
        provider,
        metadata: input.metadata ?? {},
        state: suppressed ? ("suppressed" as const) : ("queued" as const),
        scheduledFor: input.scheduledFor ?? null,
        nextAttemptAt: input.scheduledFor ?? now,
      };
      const audit = {
        eventType: suppressed ? ("suppressed" as const) : ("enqueued" as const),
        actor,
        detail: suppressed ? { reason: "recipient_on_suppression_list" } : { provider },
      };

      // 5–6. One write when the repository supports it; otherwise insert, then audit.
      if (deps.outbox.insertWithEnqueueAudit) {
        const written = await deps.outbox.insertWithEnqueueAudit(draft, audit);
        if (written.deduplicated) {
          deps.telemetry.counter("outpost.enqueue.deduplicated", 1);
          return {
            id: written.message.id,
            state: written.message.state,
            idempotencyKey: written.message.idempotencyKey,
            deduplicated: true,
          };
        }
        deps.telemetry.counter(suppressed ? "outpost.enqueue.suppressed" : "outpost.enqueue.queued", 1);
        return {
          id: written.message.id,
          state: written.message.state,
          idempotencyKey: written.message.idempotencyKey,
          deduplicated: false,
        };
      }

      const message = await deps.outbox.insert(draft);
      await deps.audit.append({
        messageId: message.id,
        eventType: audit.eventType,
        actor: audit.actor,
        detail: audit.detail,
      });
      deps.telemetry.counter(suppressed ? "outpost.enqueue.suppressed" : "outpost.enqueue.queued", 1);

      return {
        id: message.id,
        state: message.state,
        idempotencyKey: message.idempotencyKey,
        deduplicated: false,
      };
    });
  }

  /** Resolve template or raw content into subject + body. */
  private async resolveContent(input: EnqueueInput): Promise<{ subject: string; body: MessageBody }> {
    if (input.template) {
      if (!this.deps.templates) {
        throw new ValidationError("A template was supplied but no TemplateRenderer is configured");
      }
      const rendered = await this.deps.templates.render(input.template);
      // A caller-supplied subject overrides the template's, if present.
      return { subject: input.subject ?? rendered.subject, body: rendered.body };
    }
    if (input.subject === undefined) {
      throw new ValidationError("Either `template` or `subject` must be provided");
    }
    return { subject: input.subject, body: { html: input.html, text: input.text } };
  }

  /** Apply the configured strong sanitizer (or built-in fallback) to HTML. */
  private sanitizeBody(body: MessageBody): MessageBody {
    if (body.html === undefined) return body;
    const clean = this.deps.sanitizeHtml ? this.deps.sanitizeHtml(body.html) : stripDangerousHtml(body.html);
    return { ...body, html: clean };
  }
}
