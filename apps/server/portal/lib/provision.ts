import { createHash, createPublicKey } from "node:crypto";
import { productionKeyId } from "../runtime/src/seal.mjs";

// This verifies the operator's recovery attestation on this Server deployment.
// Broker independently checks its private key and its own recovery pin at open.
export function projectKeyId(slug: string): string {
  try {
    if (!/^[a-z][a-z0-9-]{2,47}$/.test(slug) ||
        ["mlkem", "showcase", "outpost-showcase"].includes(slug)) throw Error();
    const prefix = "PROJECT_" + slug.toUpperCase().replaceAll("-", "_");
    const encoded = process.env[prefix + "_PUBLIC"];
    const mac = process.env[prefix + "_MAC"];
    if (!encoded || !mac) throw Error();
    const bytes = Buffer.from(mac, "base64");
    try {
      if (bytes.length !== 32 || bytes.toString("base64") !== mac || !bytes.some(Boolean)) throw Error();
    } finally { bytes.fill(0); }
    const der = Buffer.from(encoded, "base64");
    const key = createPublicKey({ key: der, type: "spki", format: "der" });
    if (key.asymmetricKeyType !== "ml-kem-768" ||
        key.export({ type: "spki", format: "der" }).toString("base64") !== encoded) throw Error();
    const id = "v1-" + createHash("sha256").update(der).digest("hex");
    if (id === productionKeyId || id !== process.env[prefix + "_RECOVERED_KEY_ID"]) throw Error();
    return id;
  } catch {
    throw Error("Project key provisioning incomplete");
  }
}
