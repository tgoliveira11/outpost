import "server-only";
import { productionKeyId, serverSealer } from "../runtime/src/seal.mjs";
import { createHash, randomUUID } from "node:crypto";
import { getVercelOidcToken } from "@vercel/oidc";
import { z } from "zod";

const broker = "https://outpost-key-broker.vercel.app";
export const vaultPurpose = "service-vault:control:v1";
const action = z.enum(["enroll", "add", "authorize", "revoke"]);
const ceremonyId = z.string().min(1).max(256);
export const command = z.union([
  z.strictObject({ action: z.literal("status"), phase: z.literal("begin") }),
  z.strictObject({ action, phase: z.literal("begin") }),
  z.strictObject({ action, phase: z.literal("finish"), ceremonyId,
    response: z.record(z.string(), z.unknown()) }),
]);

const status = z.strictObject({
  enrolled: z.int().nonnegative(), authorized: z.boolean(), delivery: z.literal(false),
});
const challenge = z.strictObject({
  ceremonyId,
  options: z.object({ challenge: z.string().min(1) }).passthrough(),
});
type Owner = { id: string; sessionId: string };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

async function requestBroker(body: object, route: "control"|"workload"|"public-key" = "control"): Promise<unknown> {
  if (process.env.VERCEL_ENV !== "production") throw Error("Unavailable");
  const raw = JSON.stringify(body);
  const token = await getVercelOidcToken({
    audience: broker + "/" + route,
    jti: digest(raw), signal: AbortSignal.timeout(6000),
  });
  const res = await fetch(broker+"/api/"+route, {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: raw,
  });
  if (route === "workload") {
    if (res.status !== 401) throw Error("Expected isolation");
    return;
  }
  if (!res.ok) throw Error("Unavailable");
  return res.json();
}

export async function checkBroker() {
  const [record] = await Promise.all([
    requestBroker({ action:"public-key" }, "public-key"),
    requestBroker({ action:"health" }, "workload"),
  ]);
  serverSealer();
  z.strictObject({keyId:z.literal(productionKeyId), publicKey:z.literal(process.env.OUTPOST_MLKEM_PUBLIC_V1!),
    version:z.literal("v1"), encoding:z.literal("spki-der-base64"), algorithm:z.literal("ML-KEM-768")}).parse(record);
  return z.strictObject({ verified: z.literal(true), delivery: z.literal(false) })
    .parse(await requestBroker({ action: "health" }));
}

export async function control(owner: Owner, body: z.infer<typeof command>) {
  if (!owner.id || !owner.sessionId) throw Error("Unavailable");
  const data = await requestBroker({ ...body, owner: digest(owner.id), session: digest(owner.sessionId), nonce: randomUUID() });
  if (body.action === "status") return status.parse(data);
  if (body.phase === "begin") return challenge.parse(data);
  if (body.action === "add") return z.union([status, challenge]).parse(data);
  return status.parse(data);
}

export async function vaultStatus(owner: Owner) {
  return status.parse(await control(owner, { action: "status", phase: "begin" }));
}

export async function decisionRevision() {
  const state = await requestBroker({action:"revision",nonce:randomUUID()});
  return z.strictObject({revision:z.int().nonnegative(), delivery:z.literal(false)}).parse(state).revision;
}

export async function confirmShowcase(binding:string,revision:number,payloadDigest:string) {
  const result=await requestBroker({action:"confirm-showcase",nonce:randomUUID(),binding,revision,payloadDigest});
  z.strictObject({confirmed:z.literal(true),revision:z.literal(revision)}).parse(result);
}
