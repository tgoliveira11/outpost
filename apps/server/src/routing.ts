import { createHmac } from "node:crypto";

// Use a dedicated account-scoped key shared across replicas. No clear domain enters SQL.
export function destinationDomainMac(mailbox: string, key: Uint8Array): string {
  const domain = mailbox.split("@")[1]?.toLowerCase();
  if (!domain || !(key instanceof Uint8Array) || key.byteLength < 32) throw Error("unavailable");
  return createHmac("sha256",key).update("outpost:domain:v1\0").update(domain).digest("hex");
}

// Only translate SQL states raised by migration 026. Do not expose database text.
export function routingFailure(error: unknown) {
  if (error !== null && typeof error === "object" && "code" in error) {
    if (error.code === "PZ429") return "limited";
    if (error.code === "PZ503") return "unavailable";
  }
  return null;
}
