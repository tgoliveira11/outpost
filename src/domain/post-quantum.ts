/**
 * Opt-in ML-KEM-768 envelope constants (FIPS 203 + HKDF-SHA-256 + AES-256-GCM).
 *
 * This suite is not the default. Subject, metadata, lastError, and the
 * recipient HMAC stay in the clear. The provider still receives plaintext.
 */

/** `alg` value written on new ML-KEM-768 seals. */
export const ML_KEM_768_SUITE = "ml-kem-768-hkdf-sha256-aes-256-gcm";

/** Authenticated envelope version. Any other value fails closed. */
export const ML_KEM_768_PQ_VERSION = 1;

/**
 * Public HKDF salt. It is not a secret. The KEM ciphertext is not the salt.
 */
export const ML_KEM_768_HKDF_SALT = "outpost/pq/hkdf/v1";

const textEncoder = new TextEncoder();

/**
 * Length-prefixed UTF-8 segments: uint16 big-endian length, then bytes.
 * Labels differ between HKDF `info` (`hkdf`) and AES-GCM AAD (`aad`).
 */
export function encodePqSegments(parts: readonly string[]): Uint8Array {
  const pieces: Uint8Array[] = [];
  let total = 0;
  for (const part of parts) {
    const body = textEncoder.encode(part);
    if (body.byteLength > 0xffff) {
      throw new Error("pq segment is too long");
    }
    const chunk = new Uint8Array(2 + body.byteLength);
    chunk[0] = (body.byteLength >>> 8) & 0xff;
    chunk[1] = body.byteLength & 0xff;
    chunk.set(body, 2);
    pieces.push(chunk);
    total += chunk.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const piece of pieces) {
    out.set(piece, offset);
    offset += piece.byteLength;
  }
  return out;
}
