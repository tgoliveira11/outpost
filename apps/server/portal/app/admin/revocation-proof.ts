import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

type Owner = { id: string; sessionId: string };
const lifetime = 5 * 60 * 1000;

function signature(owner: Owner, id: string, issued: string, nonce: string) {
  const secret = process.env.NEXTAUTH_SECRET?.trim();
  if (!owner.sessionId || !owner.id || !secret || secret.length < 32) throw Error("Unavailable");
  return createHmac("sha256", secret)
    .update(JSON.stringify(["outpost:g2:revoke:v1", owner.id, owner.sessionId, id, issued, nonce]))
    .digest();
}

export function issueProof(owner: Owner, id: string) {
  const issued = String(Date.now());
  const nonce = randomBytes(24).toString("hex");
  return [issued, nonce, signature(owner, id, issued, nonce).toString("hex")].join(".");
}

export function validProof(owner: Owner, id: string, proof: string) {
  if (!/^\d{13}\.[a-f0-9]{48}\.[a-f0-9]{64}$/.test(proof)) return false;
  const [issued, nonce, mac] = proof.split(".");
  const age = Date.now() - Number(issued);
  return age >= 0 && age < lifetime &&
    timingSafeEqual(signature(owner, id, issued, nonce), Buffer.from(mac, "hex"));
}
