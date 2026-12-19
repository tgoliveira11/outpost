import { createHash, createPublicKey } from "node:crypto";
import { MlKem768SealEncryptor } from "@tgoliveira/outpost/adapters";

// Independent production fingerprint from the provisioning machine.
// Rotation requires a reviewed pin update before a new version is accepted.
export const productionKeyId = "v1-c07f9e0f291df77ed5d199fcc88d91747a4ea679aeac318fa22c8b2c3f2cdd5b";

export function serverSealer() {
  const encoded = process.env.OUTPOST_MLKEM_PUBLIC_V1;
  if (!encoded) throw Error("Message encryption unavailable");
  const der = Buffer.from(encoded, "base64");
  if (der.toString("base64") !== encoded) throw Error("Invalid public key");
  const publicKey = createPublicKey({key:der,format:"der",type:"spki"});
  if (publicKey.asymmetricKeyType !== "ml-kem-768") throw Error("Invalid key suite");
  const keyId = "v1-" + createHash("sha256").update(der).digest("hex");
  const development = !process.env.VERCEL && process.env.NODE_ENV !== "production" &&
    process.env.OUTPOST_KEY_CONTEXT === "development";
  if (!development && keyId !== productionKeyId) throw Error("Untrusted public key");
  return new MlKem768SealEncryptor(publicKey,keyId);
}

// The ID and trusted namespace together bind this envelope to a single row.
export function messageContext(namespace, id) {
  if (!namespace || !id) throw Error("Missing message identity");
  return {messageId:JSON.stringify([namespace,id]),column:"body"};
}

export async function sealMessage(namespace, id, canonicalRequest) {
  if (!(canonicalRequest instanceof Uint8Array) || !canonicalRequest.byteLength) throw Error("Invalid message");
  return serverSealer().seal(Buffer.from(canonicalRequest).toString("base64"),messageContext(namespace,id));
}

export function storageStatus() {
  try {
    return serverSealer().alg === "ml-kem-768-hkdf-sha256-aes-256-gcm" ? "ml-kem-768" : "blocked";
  } catch {
    return "blocked";
  }
}
