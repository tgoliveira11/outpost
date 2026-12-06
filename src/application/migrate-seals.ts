import type { CoreDeps } from "./context.js";
import type { Sealed } from "../domain/message.js";
import { ML_KEM_768_SUITE } from "../domain/post-quantum.js";
import type { SealContext } from "../ports/crypto.js";
import type { OutboxRepository, OutboxSealMigration } from "../ports/repositories.js";

const DEFAULT_BATCH = 50;
const MAX_BATCH = 100;

const PLAIN_ALG = "plain";
const AES_ALG = "aes-256-gcm";
const HYBRID_ALG = "hybrid-rsa-aes-256-gcm";

/** Opens one stored envelope. Legacy readers are selected by `alg`. */
export interface SealReader {
  open(sealed: Sealed, context?: SealContext): Promise<string>;
}

/**
 * One reader each for the three algorithms that already exist.
 * The ML-KEM suite is opened with the process `openEncryptor`, not this map.
 */
export interface LegacyAlgorithmOpeners {
  readonly plain: SealReader;
  readonly "aes-256-gcm": SealReader;
  readonly "hybrid-rsa-aes-256-gcm": SealReader;
}

export interface MigrateSealsInput {
  readonly activeKeyId: string;
  readonly legacyOpeners: LegacyAlgorithmOpeners;
  readonly afterId?: string;
  readonly batchSize?: number;
}

/** One id-ordered page. Repeat with `afterId` set to `lastId` until `done`. */
export interface MigrateSealsPage {
  readonly scanned: number;
  readonly migrated: number;
  readonly skippedSending: number;
  readonly skippedRedacted: number;
  readonly skippedCurrent: number;
  readonly failed: number;
  readonly conflicts: number;
  /** CAS wrote the seals and the following audit append threw. The seals stay. */
  readonly auditFailed: number;
  readonly lastId: string | null;
  readonly done: boolean;
}

type PqSealed = Sealed & { readonly pqVersion?: number };

type RowResult =
  | "skipped_sending"
  | "skipped_redacted"
  | "skipped_current"
  | "migrated"
  | "migrated_audit_failed"
  | "conflict"
  | "failed";

/**
 * Explicit opt-in reseal. Not called from `send` or `tickSend`.
 * A repository without `OutboxSealMigration` still sends; this use case refuses it.
 */
export class MigrateSeals {
  constructor(private readonly deps: CoreDeps) {}

  async execute(input: MigrateSealsInput): Promise<MigrateSealsPage> {
    if (input.activeKeyId.trim() === "") {
      throw new Error("ml-kem-768 active key id is required");
    }
    const port = sealMigration(this.deps.outbox);
    if (!port) {
      throw new Error("seal migration is not supported by this outbox");
    }

    const limit = pageLimit(input.batchSize);
    const rows = await port.listSealsForMigration({ afterId: input.afterId, limit });
    const counts = {
      scanned: rows.length,
      migrated: 0,
      skippedSending: 0,
      skippedRedacted: 0,
      skippedCurrent: 0,
      failed: 0,
      conflicts: 0,
      auditFailed: 0,
    };

    for (const row of rows) {
      const outcome = await this.migrateRow(port, input, row);
      if (outcome === "skipped_sending") counts.skippedSending += 1;
      else if (outcome === "skipped_redacted") counts.skippedRedacted += 1;
      else if (outcome === "skipped_current") counts.skippedCurrent += 1;
      else if (outcome === "migrated" || outcome === "migrated_audit_failed") {
        counts.migrated += 1;
        if (outcome === "migrated_audit_failed") counts.auditFailed += 1;
      } else if (outcome === "conflict") counts.conflicts += 1;
      else counts.failed += 1;
    }
    return {
      ...counts,
      lastId: rows.length === 0 ? (input.afterId ?? null) : rows[rows.length - 1]!.id,
      done: rows.length < limit,
    };
  }

  private async migrateRow(
    port: OutboxSealMigration,
    input: MigrateSealsInput,
    row: {
      id: string;
      state: string;
      updatedAt: Date;
      recipientSealed: Sealed;
      bodySealed: Sealed;
    },
  ): Promise<RowResult> {
    const alg = columnAlg(row.recipientSealed, row.bodySealed);
    const keyId = row.bodySealed.keyId ?? row.recipientSealed.keyId ?? null;

    if (row.state === "sending") {
      this.logRow(row.id, alg, keyId, "skipped_sending");
      return "skipped_sending";
    }
    if (row.recipientSealed.alg === "redacted" || row.bodySealed.alg === "redacted") {
      this.logRow(row.id, alg, keyId, "skipped_redacted");
      return "skipped_redacted";
    }
    if (isCurrent(row.recipientSealed, input.activeKeyId) && isCurrent(row.bodySealed, input.activeKeyId)) {
      try {
        await this.readColumn(input, row.id, "recipient", row.recipientSealed);
        await this.readColumn(input, row.id, "body", row.bodySealed);
      } catch {
        this.logRow(row.id, ML_KEM_768_SUITE, input.activeKeyId, "failed");
        return "failed";
      }
      this.logRow(row.id, ML_KEM_768_SUITE, input.activeKeyId, "skipped_current");
      return "skipped_current";
    }

    let recipientPlain: string;
    let bodyPlain: string;
    try {
      recipientPlain = await this.readColumn(input, row.id, "recipient", row.recipientSealed);
      bodyPlain = await this.readColumn(input, row.id, "body", row.bodySealed);
    } catch {
      this.logRow(row.id, alg, keyId, "failed");
      return "failed";
    }

    let nextRecipient: Sealed;
    let nextBody: Sealed;
    try {
      nextRecipient = await this.reseal(row.id, "recipient", recipientPlain, input.activeKeyId);
      nextBody = await this.reseal(row.id, "body", bodyPlain, input.activeKeyId);
      const openedRecipient = await this.deps.openEncryptor.open(nextRecipient, {
        messageId: row.id,
        column: "recipient",
      });
      const openedBody = await this.deps.openEncryptor.open(nextBody, {
        messageId: row.id,
        column: "body",
      });
      if (openedRecipient !== recipientPlain || openedBody !== bodyPlain) {
        this.logRow(row.id, alg, keyId, "failed");
        return "failed";
      }
    } catch {
      this.logRow(row.id, alg, keyId, "failed");
      return "failed";
    }

    let wrote: boolean;
    try {
      wrote = await port.replaceSealsIfUnchanged(
        row.id,
        { recipientSealed: nextRecipient, bodySealed: nextBody },
        {
          updatedAt: row.updatedAt,
          recipientSealed: row.recipientSealed,
          bodySealed: row.bodySealed,
        },
      );
    } catch {
      this.logRow(row.id, alg, keyId, "failed");
      return "failed";
    }
    if (!wrote) {
      this.logRow(row.id, alg, keyId, "conflict");
      return "conflict";
    }

    try {
      await this.deps.audit.append({
        messageId: row.id,
        eventType: "seal_migrated",
        actor: "system:migrate-seals",
        detail: { messageId: row.id, alg: ML_KEM_768_SUITE, keyId: input.activeKeyId },
      });
    } catch {
      this.logRow(row.id, ML_KEM_768_SUITE, input.activeKeyId, "audit_failed");
      return "migrated_audit_failed";
    }
    this.logRow(row.id, ML_KEM_768_SUITE, input.activeKeyId, "migrated");
    return "migrated";
  }

  private async readColumn(
    input: MigrateSealsInput,
    messageId: string,
    column: SealContext["column"],
    sealed: Sealed,
  ): Promise<string> {
    const reader = readerFor(sealed.alg, input.legacyOpeners, this.deps.openEncryptor);
    return reader.open(sealed, { messageId, column });
  }

  private async reseal(
    messageId: string,
    column: SealContext["column"],
    plaintext: string,
    activeKeyId: string,
  ): Promise<Sealed> {
    const sealed = await this.deps.sealEncryptor.seal(plaintext, { messageId, column });
    const pq = sealed as PqSealed;
    if (
      sealed.alg !== ML_KEM_768_SUITE ||
      pq.pqVersion !== 1 ||
      sealed.bound !== true ||
      sealed.keyId !== activeKeyId
    ) {
      throw new Error("ml-kem-768 seal failed");
    }
    return sealed;
  }

  /** Counts live on the page. The line log has no plaintext and no ciphertext. */
  private logRow(messageId: string, alg: string, keyId: string | null, result: string): void {
    this.deps.logger.log("info", "seal migration", { messageId, alg, keyId, result });
  }
}

function sealMigration(outbox: OutboxRepository): OutboxSealMigration | null {
  const candidate = outbox as OutboxRepository & Partial<OutboxSealMigration>;
  if (
    typeof candidate.listSealsForMigration !== "function" ||
    typeof candidate.replaceSealsIfUnchanged !== "function"
  ) {
    return null;
  }
  return candidate as OutboxRepository & OutboxSealMigration;
}

function pageLimit(batchSize: number | undefined): number {
  if (batchSize === undefined || !Number.isFinite(batchSize) || batchSize <= 0) return DEFAULT_BATCH;
  return Math.min(MAX_BATCH, Math.floor(batchSize));
}

function readerFor(alg: string, legacy: LegacyAlgorithmOpeners, suiteOpener: SealReader): SealReader {
  if (alg === ML_KEM_768_SUITE) return suiteOpener;
  if (alg === PLAIN_ALG) return legacy.plain;
  if (alg === AES_ALG) return legacy[AES_ALG];
  if (alg === HYBRID_ALG) return legacy[HYBRID_ALG];
  throw new Error("sealed algorithm has no reader");
}

function isCurrent(sealed: Sealed, activeKeyId: string): boolean {
  const pq = sealed as PqSealed;
  return (
    sealed.alg === ML_KEM_768_SUITE &&
    pq.pqVersion === 1 &&
    sealed.bound === true &&
    sealed.keyId === activeKeyId
  );
}

function columnAlg(recipient: Sealed, body: Sealed): string {
  return recipient.alg === body.alg ? recipient.alg : `${recipient.alg},${body.alg}`;
}
