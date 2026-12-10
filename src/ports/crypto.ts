import type { Sealed } from "../domain/message.js";

/**
 * Encryption ports (TDR §5.4).
 *
 * `Encryptor` is split into seal (write) and open (read) so the asymmetric,
 * least-privilege model is expressible in the type system: the ingestion API
 * is wired with a seal-only encryptor (public key), while the send worker holds
 * the open-capable one (private key). Compromising the web API therefore can
 * never read plaintext bodies back.
 */
/**
 * Column a sealed value is bound to. The address and the body are not part of this.
 * `inbox` is a separate column from the email recipient and body.
 */
export type SealColumn = "recipient" | "body" | "inbox";

/**
 * Binds a new ciphertext to one row and one column.
 * Omit it and an email seal/open keeps the previous behavior, so an older
 * envelope still opens. An inbox seal requires `tenantId` and `recipientRef`.
 * Those fields are not part of an email envelope.
 */
export interface SealContext {
  readonly messageId: string;
  readonly column: SealColumn;
  readonly tenantId?: string;
  readonly recipientRef?: string;
}

export interface Encryptor {
  /** Algorithm tag stamped onto produced `Sealed` values. */
  readonly alg: string;
  /** Encrypt plaintext for storage at rest. */
  seal(plaintext: string, context?: SealContext): Promise<Sealed>;
  /**
   * Decrypt a sealed value. Seal-only encryptors (public-key ingestion side)
   * reject this with an error — by construction they cannot read.
   * When `context` is set, a bound envelope must match that message id and column.
   */
  open(sealed: Sealed, context?: SealContext): Promise<string>;
}

/**
 * Deterministic keyed HMAC of a recipient address. Used as the searchable
 * column for suppression matching and idempotency-by-recipient when the
 * plaintext recipient is encrypted (TDR §5.4 condition 3). Deterministic so the
 * same address always maps to the same digest; keyed so the digest cannot be
 * brute-forced from a leaked dump without the key.
 */
export interface RecipientHasher {
  hash(address: string): string;
}
