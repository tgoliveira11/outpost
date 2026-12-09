import * as nodeCrypto from "node:crypto";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";
import {
  encodePqSegments,
  ML_KEM_768_HKDF_SALT,
  ML_KEM_768_PQ_VERSION,
  ML_KEM_768_SUITE,
} from "../../domain/post-quantum.js";
import type { Sealed } from "../../domain/message.js";
import type { Encryptor, SealContext } from "../../ports/crypto.js";

/**
 * Opt-in ML-KEM-768 seal and open. Not the default (`mode: "none"`).
 *
 * The KEM shared secret is not the AES key. HKDF-SHA-256 derives 32 bytes.
 * AES-256-GCM authenticates the seal. A successful decapsulation does not.
 * Subject, metadata, lastError, and the recipient HMAC stay in the clear.
 * The provider still receives plaintext. This is not end-to-end encryption.
 *
 * `createOutpost` never injects `kem`. A caller-supplied `kem` is a test
 * double for HKDF and GCM. It is not a runtime fallback to AES, RSA, or plain.
 */

const RUNTIME_UNAVAILABLE = "ml-kem-768 is not available in this runtime";
const ENCAPSULATION_KEY_REQUIRED = "ml-kem-768 encapsulation key is required";
const ACTIVE_KEY_ID_REQUIRED = "ml-kem-768 active key id is required";
const KEY_REJECTED = "ml-kem-768 key was rejected";
const SEAL_FAILED = "ml-kem-768 seal failed";
const OPEN_FAILED = "ml-kem-768 open failed";
const SEAL_CANNOT_OPEN = "ml-kem-768 seal encryptor cannot open";
const OPEN_CANNOT_SEAL = "ml-kem-768 open encryptor cannot seal";

const KEM_CIPHERTEXT_BYTES = 1088;
const SHARED_SECRET_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AES_ALG = "aes-256-gcm";

/**
 * Narrow view of `node:crypto` for APIs added after the Node 20 typings.
 * The module itself still imports on Node 20. Absence of the functions is
 * a hard error for this mode. There is no fallback.
 */
type NodeCryptoWithKem = typeof nodeCrypto & {
  encapsulate?: (key: KeyObject) => { sharedKey: Uint8Array; ciphertext: Uint8Array };
  decapsulate?: (key: KeyObject, ciphertext: Uint8Array) => Uint8Array;
};

export type MlKem768KeyMaterial =
  | KeyObject
  | string
  | Buffer
  | { readonly der: Buffer; readonly encoding: "spki" | "pkcs8" };

/** Test double. Not used by `createOutpost`. */
export interface MlKem768Kem {
  encapsulate(key: KeyObject): { sharedKey: Uint8Array; ciphertext: Uint8Array };
  decapsulate(key: KeyObject, ciphertext: Uint8Array): Uint8Array;
}

interface KeyObjectLike {
  readonly type: string;
  readonly asymmetricKeyType?: string | null;
}

function nativeKem(): MlKem768Kem {
  const api = nodeCrypto as NodeCryptoWithKem;
  if (typeof api.encapsulate !== "function" || typeof api.decapsulate !== "function") {
    throw new Error(RUNTIME_UNAVAILABLE);
  }
  const encapsulate = api.encapsulate;
  const decapsulate = api.decapsulate;
  return {
    encapsulate: (key) => encapsulate(key),
    decapsulate: (key, ciphertext) => decapsulate(key, ciphertext),
  };
}

function isKeyObjectLike(value: unknown): value is KeyObjectLike {
  if (value instanceof nodeCrypto.KeyObject) return true;
  if (typeof value !== "object" || value === null) return false;
  const record = value as { type?: unknown; asymmetricKeyType?: unknown };
  return typeof record.type === "string" && (record.asymmetricKeyType === undefined || typeof record.asymmetricKeyType === "string");
}

function rejectKey(): never {
  throw new Error(KEY_REJECTED);
}

function assertMlKem(key: KeyObjectLike, role: "public" | "private"): KeyObject {
  const kind = key.asymmetricKeyType as string | undefined;
  if (key.type !== role || kind !== "ml-kem-768") rejectKey();
  return key as KeyObject;
}

function isSpkiPem(material: string): boolean {
  return material.includes("-----BEGIN PUBLIC KEY-----") && !material.includes("PRIVATE KEY-----");
}

function loadEncapsulationKey(material: MlKem768KeyMaterial, allowStructural: boolean): KeyObject {
  try {
    if (isKeyObjectLike(material) && (material instanceof nodeCrypto.KeyObject || allowStructural)) {
      return assertMlKem(material, "public");
    }
    if (typeof material === "string") {
      if (!isSpkiPem(material)) rejectKey();
      return assertMlKem(nodeCrypto.createPublicKey(material), "public");
    }
    if (Buffer.isBuffer(material)) {
      return assertMlKem(
        nodeCrypto.createPublicKey({ key: material, format: "der", type: "spki" }),
        "public",
      );
    }
    if (typeof material === "object" && material !== null && "der" in material) {
      if (material.encoding !== "spki" || !Buffer.isBuffer(material.der)) rejectKey();
      return assertMlKem(
        nodeCrypto.createPublicKey({ key: material.der, format: "der", type: "spki" }),
        "public",
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message === KEY_REJECTED) throw error;
    rejectKey();
  }
  rejectKey();
}

function loadDecapsulationKey(material: MlKem768KeyMaterial, allowStructural: boolean): KeyObject {
  try {
    if (isKeyObjectLike(material) && (material instanceof nodeCrypto.KeyObject || allowStructural)) {
      return assertMlKem(material, "private");
    }
    if (typeof material === "string") {
      return assertMlKem(nodeCrypto.createPrivateKey(material), "private");
    }
    if (Buffer.isBuffer(material)) {
      return assertMlKem(
        nodeCrypto.createPrivateKey({ key: material, format: "der", type: "pkcs8" }),
        "private",
      );
    }
    if (typeof material === "object" && material !== null && "der" in material) {
      if (material.encoding !== "pkcs8" || !Buffer.isBuffer(material.der)) rejectKey();
      return assertMlKem(
        nodeCrypto.createPrivateKey({ key: material.der, format: "der", type: "pkcs8" }),
        "private",
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message === KEY_REJECTED) throw error;
    rejectKey();
  }
  rejectKey();
}

function blankKeyId(value: unknown): boolean {
  return typeof value !== "string" || value.trim().length === 0;
}

function requireActiveKeyId(activeKeyId: string): string {
  if (blankKeyId(activeKeyId)) throw new Error(ACTIVE_KEY_ID_REQUIRED);
  return activeKeyId;
}

function derSpki(key: KeyObject): Buffer {
  const exported = key.export({ format: "der", type: "spki" });
  const copy = typeof exported === "string" ? Buffer.from(exported) : Buffer.from(exported);
  if (Buffer.isBuffer(exported)) exported.fill(0);
  return copy;
}

function sameSpki(left: KeyObject, right: KeyObject): boolean {
  let leftDer: Buffer | undefined;
  let rightDer: Buffer | undefined;
  try {
    leftDer = derSpki(left);
    rightDer = derSpki(right);
    if (leftDer.length === 0 || leftDer.length !== rightDer.length) return false;
    return nodeCrypto.timingSafeEqual(leftDer, rightDer);
  } catch (error) {
    if (error instanceof Error && error.message === KEY_REJECTED) throw error;
    return false;
  } finally {
    leftDer?.fill(0);
    rightDer?.fill(0);
  }
}

/**
 * Worker configuration must include the active id's private key, and that
 * private key must derive the configured encapsulation key. Called only for
 * a non-empty decapsulation list. An empty list stays seal-only.
 */
export function assertMlKem768ActiveDecapsulation(
  activeKeyId: string,
  encapsulationKey: MlKem768KeyMaterial,
  decapsulationKeys: readonly { keyId: string; privateKey: MlKem768KeyMaterial }[],
): void {
  const api = nodeCrypto as NodeCryptoWithKem;
  if (typeof api.encapsulate !== "function" || typeof api.decapsulate !== "function") {
    throw new Error(RUNTIME_UNAVAILABLE);
  }
  if (encapsulationKey === undefined || encapsulationKey === null) {
    throw new Error(ENCAPSULATION_KEY_REQUIRED);
  }
  const id = requireActiveKeyId(activeKeyId);
  const seen = new Set<string>();
  let activePrivate: MlKem768KeyMaterial | undefined;
  for (const entry of decapsulationKeys) {
    if (!entry || blankKeyId(entry.keyId)) rejectKey();
    if (seen.has(entry.keyId)) rejectKey();
    seen.add(entry.keyId);
    if (entry.privateKey === undefined || entry.privateKey === null) rejectKey();
    if (entry.keyId === id) activePrivate = entry.privateKey;
  }
  if (activePrivate === undefined) rejectKey();
  const publicKey = loadEncapsulationKey(encapsulationKey, false);
  const privateKey = loadDecapsulationKey(activePrivate, false);
  let derived: KeyObject;
  try {
    derived = nodeCrypto.createPublicKey(privateKey);
  } catch (error) {
    if (error instanceof Error && error.message === KEY_REJECTED) throw error;
    rejectKey();
  }
  if (!sameSpki(publicKey, derived)) rejectKey();
}

function canonicalBytes(value: unknown, length?: number): Buffer {
  if (typeof value !== "string") throw new Error(OPEN_FAILED);
  const decoded = Buffer.from(value, "base64");
  if (decoded.toString("base64") !== value) throw new Error(OPEN_FAILED);
  if (length !== undefined && decoded.length !== length) throw new Error(OPEN_FAILED);
  return decoded;
}

function copyBytes(value: Uint8Array, length: number): Buffer {
  const bytes = Buffer.from(value);
  if (bytes.length !== length) {
    bytes.fill(0);
    throw new Error("ml-kem length");
  }
  return bytes;
}

function ownedSecret(produced: ArrayBuffer | ArrayBufferView): Buffer {
  if (ArrayBuffer.isView(produced)) {
    const copy = Buffer.alloc(produced.byteLength);
    Buffer.from(produced.buffer, produced.byteOffset, produced.byteLength).copy(copy);
    return copy;
  }
  const copy = Buffer.alloc(produced.byteLength);
  Buffer.from(produced).copy(copy);
  return copy;
}

function deriveAesKey(sharedSecret: Uint8Array, keyId: string): Buffer {
  const ikm = copyBytes(sharedSecret, SHARED_SECRET_BYTES);
  let raw: ArrayBuffer | ArrayBufferView | undefined;
  try {
    const info = encodePqSegments(["hkdf", String(ML_KEM_768_PQ_VERSION), ML_KEM_768_SUITE, keyId]);
    raw = hkdfSync(
      "sha256",
      ikm,
      Buffer.from(ML_KEM_768_HKDF_SALT, "utf8"),
      Buffer.from(info),
      32,
    );
    return ownedSecret(raw);
  } finally {
    ikm.fill(0);
    if (raw && ArrayBuffer.isView(raw)) {
      new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).fill(0);
    } else if (raw) {
      new Uint8Array(raw).fill(0);
    }
  }
}

function aadBytes(keyId: string, context: SealContext): Uint8Array {
  const parts = [
    "aad",
    String(ML_KEM_768_PQ_VERSION),
    ML_KEM_768_SUITE,
    keyId,
    context.messageId,
    context.column,
  ];
  if (context.column === "inbox") parts.push(context.tenantId ?? "", context.recipientRef ?? "");
  return encodePqSegments(parts);
}

function requireContext(context: SealContext | undefined): SealContext {
  if (!context || context.messageId.length === 0) throw new Error(SEAL_FAILED);
  if (context.column === "recipient" || context.column === "body") return context;
  if (context.column === "inbox" && context.tenantId && context.recipientRef) return context;
  throw new Error(SEAL_FAILED);
}

/** Holds only the encapsulation (public) key. `open` does not decapsulate. */
export class MlKem768SealEncryptor implements Encryptor {
  readonly alg = ML_KEM_768_SUITE;
  readonly #publicKey: KeyObject;
  readonly #activeKeyId: string;
  readonly #kem: MlKem768Kem;

  constructor(encapsulationKey: MlKem768KeyMaterial, activeKeyId: string, kem?: MlKem768Kem) {
    this.#kem = kem ?? nativeKem();
    if (encapsulationKey === undefined || encapsulationKey === null) {
      throw new Error(ENCAPSULATION_KEY_REQUIRED);
    }
    this.#activeKeyId = requireActiveKeyId(activeKeyId);
    this.#publicKey = loadEncapsulationKey(encapsulationKey, kem !== undefined);
  }

  async seal(plaintext: string, context?: SealContext): Promise<Sealed> {
    let aesKey: Buffer | undefined;
    try {
      const bound = requireContext(context);
      const encapsulated = this.#kem.encapsulate(this.#publicKey);
      const shared = copyBytes(encapsulated.sharedKey, SHARED_SECRET_BYTES);
      try {
        aesKey = deriveAesKey(shared, this.#activeKeyId);
      } finally {
        shared.fill(0);
      }
      const kemCiphertext = copyBytes(encapsulated.ciphertext, KEM_CIPHERTEXT_BYTES);
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(AES_ALG, aesKey, iv);
      cipher.setAAD(Buffer.from(aadBytes(this.#activeKeyId, bound)));
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      if (tag.length !== TAG_BYTES) throw new Error(SEAL_FAILED);
      return {
        alg: ML_KEM_768_SUITE,
        pqVersion: ML_KEM_768_PQ_VERSION,
        ciphertext: ciphertext.toString("base64"),
        iv: iv.toString("base64"),
        tag: tag.toString("base64"),
        kemCiphertext: kemCiphertext.toString("base64"),
        keyId: this.#activeKeyId,
        bound: true,
      };
    } catch (error) {
      if (error instanceof Error && error.message === SEAL_FAILED) throw error;
      throw new Error(SEAL_FAILED);
    } finally {
      aesKey?.fill(0);
    }
  }

  async open(): Promise<string> {
    throw new Error(SEAL_CANNOT_OPEN);
  }
}

/** Holds only decapsulation (private) keys, one per `keyId`. `seal` does not encapsulate. */
export class MlKem768OpenEncryptor implements Encryptor {
  readonly alg = ML_KEM_768_SUITE;
  readonly #keys: ReadonlyMap<string, KeyObject>;
  readonly #kem: MlKem768Kem;

  constructor(
    keys: readonly { keyId: string; privateKey: MlKem768KeyMaterial }[],
    kem?: MlKem768Kem,
  ) {
    this.#kem = kem ?? nativeKem();
    if (!Array.isArray(keys)) rejectKey();
    const map = new Map<string, KeyObject>();
    for (const entry of keys) {
      if (!entry || blankKeyId(entry.keyId)) rejectKey();
      if (map.has(entry.keyId)) rejectKey();
      if (entry.privateKey === undefined || entry.privateKey === null) rejectKey();
      map.set(entry.keyId, loadDecapsulationKey(entry.privateKey, kem !== undefined));
    }
    this.#keys = map;
  }

  async seal(): Promise<Sealed> {
    throw new Error(OPEN_CANNOT_SEAL);
  }

  async open(sealed: Sealed, context?: SealContext): Promise<string> {
    let aesKey: Buffer | undefined;
    try {
      if (sealed.alg !== ML_KEM_768_SUITE) throw new Error(OPEN_FAILED);
      if (sealed.pqVersion !== ML_KEM_768_PQ_VERSION) throw new Error(OPEN_FAILED);
      if (sealed.bound !== true) throw new Error(OPEN_FAILED);
      let boundContext: SealContext;
      try {
        boundContext = requireContext(context);
      } catch {
        throw new Error(OPEN_FAILED);
      }
      const keyId = sealed.keyId;
      if (typeof keyId !== "string" || keyId.trim().length === 0) throw new Error(OPEN_FAILED);
      const privateKey = this.#keys.get(keyId);
      if (privateKey === undefined) throw new Error(OPEN_FAILED);
      const kemCiphertext = canonicalBytes(sealed.kemCiphertext, KEM_CIPHERTEXT_BYTES);
      const iv = canonicalBytes(sealed.iv, IV_BYTES);
      const tag = canonicalBytes(sealed.tag, TAG_BYTES);
      const ciphertext = canonicalBytes(sealed.ciphertext);
      const shared = copyBytes(this.#kem.decapsulate(privateKey, kemCiphertext), SHARED_SECRET_BYTES);
      try {
        aesKey = deriveAesKey(shared, keyId);
      } finally {
        shared.fill(0);
      }
      const decipher = createDecipheriv(AES_ALG, aesKey, iv);
      decipher.setAAD(Buffer.from(aadBytes(keyId, boundContext)));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return plaintext.toString("utf8");
    } catch (error) {
      if (error instanceof Error && error.message === OPEN_FAILED) throw error;
      throw new Error(OPEN_FAILED);
    } finally {
      aesKey?.fill(0);
    }
  }
}
