import type { Encryptor, SealContext } from "../../ports/crypto.js";
import type { Sealed } from "../../domain/message.js";

const CANNOT_SEAL = "legacy algorithm opener cannot seal";
const NO_READER = "sealed algorithm has no reader";

/**
 * Explicit transition reader. Selects one opener by the envelope `alg`.
 * It is not a fallback inside `MlKem768OpenEncryptor`. The strict ML-KEM
 * opener does not open `plain`, AES, or RSA. This object does not seal.
 */
export class LegacyAlgorithmOpenEncryptor implements Encryptor {
  readonly alg = "legacy-algorithm-open";
  readonly #readers: ReadonlyMap<string, Encryptor>;

  constructor(readers: Readonly<Record<string, Encryptor>>) {
    const map = new Map<string, Encryptor>();
    for (const [alg, reader] of Object.entries(readers)) {
      if (alg.length === 0 || typeof reader?.open !== "function") {
        throw new Error(NO_READER);
      }
      map.set(alg, reader);
    }
    this.#readers = map;
  }

  async seal(): Promise<Sealed> {
    throw new Error(CANNOT_SEAL);
  }

  async open(sealed: Sealed, context?: SealContext): Promise<string> {
    const reader = this.#readers.get(sealed.alg);
    if (!reader) throw new Error(NO_READER);
    return reader.open(sealed, context);
  }
}
