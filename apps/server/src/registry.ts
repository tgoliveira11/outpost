import { createHash, randomUUID, verify, type KeyObject } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { TLSSocket } from "node:tls";
import type { secureAuthAuthority } from "./secure-auth.ts";
import { canonical } from "./renderer.ts";
import { messageFailure } from "./message-responses.ts";

import type { Connection } from "./transaction.ts";
import type { Principal } from "./secure-auth.ts";
import { manifestDigest, validateManifest, type Manifest } from "./renderer.ts";

type Pin = Readonly<Pick<Manifest, "id" | "version" | "locale" | "digest">>;

function matches(m: Manifest, pin: Pin) {
  return m.id === pin.id && m.version === pin.version && m.locale === pin.locale && m.digest === pin.digest;
}

// The caller binds op_api and supplies the digest from the authenticated namespace policy.
export async function resolveTemplate(db: Connection, pin: Pin): Promise<Manifest> {
  const expected = { ...pin };
  const { rows: [row] } = await db.query(
    "SELECT op.resolve_variant($1,$2,$3,$4) AS manifest",
    [expected.id, expected.version, expected.locale, expected.digest],
  ).catch(() => { throw new Error("unavailable"); });
  const manifest = row?.manifest as Manifest | undefined;
  if (!manifest || !matches(manifest, expected)) throw new Error("not_found");
  if (manifestDigest(manifest) !== expected.digest) throw new Error("unavailable");
  return manifest;
}

// Internal capability supplied exclusively by the trusted provenance verifier.
// Never deserialize this object from an HTTP request or application manifest.
type VerifiedPublication = Pin & Readonly<{
  namespace: string;
  serviceAccountId: string;
  grantRevision: string;
  audience: string;
  commit: string;
  compiler: string;
  allowedCompilers: readonly string[];
  approvedLinks: readonly string[];
  requiredLocales: readonly string[];
  attestationRef: string;
}>;

// Run inside secureAuthAuthority.verify using the CI-only pool. Commit precedes the external ACK.
async function publishTemplate(db: Connection, p: Principal, proof: VerifiedPublication, input: unknown) {
  if (!p.enabled || !p.active || !(p.expiresAt > Date.now()) ||
      p.scopes.length !== 1 || p.scopes[0] !== "templates:publish" ||
      p.namespace !== proof.namespace || p.serviceAccountId !== proof.serviceAccountId ||
      p.grantRevision !== proof.grantRevision || p.audience !== proof.audience ||
      !proof.attestationRef.trim() || !proof.allowedCompilers.includes(proof.compiler) ||
      !proof.requiredLocales.includes(proof.locale)) throw new Error("forbidden");
  const m = validateManifest(input, proof.approvedLinks);
  if (!matches(m, proof) || m.compiler !== proof.compiler || m.commit !== proof.commit)
    throw new Error("forbidden");
  const receipt = { id: m.id, version: m.version, locale: m.locale, digest: m.digest };
  const values = [JSON.stringify(m), [...proof.requiredLocales], proof.attestationRef,
    p.tenantId, p.applicationId, p.environment];
  try {
    await db.query("SET LOCAL ROLE op_template_ci");
    await db.query("SELECT set_config('op.namespace_id',$1,true), set_config('op.actor',$2,true)",
      [p.namespace, p.serviceAccountId]);
    const { rows: [row] } = await db.query(
      "SELECT op.publish_variant($1::jsonb,$2::text[],$3,$4,$5,$6) AS inserted", values);
    if (typeof row?.inserted !== "boolean" || !(p.expiresAt > Date.now())) throw new Error("unavailable");
    return { ...receipt, inserted: row.inserted };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "PZ409")
      throw new Error("conflict");
    throw new Error("unavailable");
  }
}

type Policy = Pick<VerifiedPublication, "namespace" | "serviceAccountId" | "grantRevision" |
  "audience" | "allowedCompilers" | "approvedLinks" | "requiredLocales"> & {
  repository: string; repositoryId: string; ownerId: string; ref: string;
  workflowPath: string; workflowSha: string; templateId: string;
  keys: ReadonlyMap<string, KeyObject>; trustUntil: number;
};
const deny = (): never => { throw Error("forbidden"); };
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
function decode(s: string) {
  const bytes = Buffer.from(s,"base64url");
  if (!s || bytes.toString("base64url") !== s) return deny();
  return bytes;
}
function artifact(bytes: Buffer) {
  const value = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  const exact = canonical(value);
  if (!bytes.equals(Buffer.from(exact)) && !bytes.equals(Buffer.from(exact+"\n"))) return deny();
  return value;
}

// The workflow signs a commitment to the complete deployment lock through its OIDC audience.
function proofFor(jwt: string, encoded: string, body: Buffer, policy: Policy) {
  try {
    const [header,payload,sig,...extra] = jwt.split(".");
    if (!header || !payload || !sig || extra.length || jwt.length>8192 || encoded.length>6144) return deny();
    const h = JSON.parse(decode(header).toString());
    const key = policy.keys.get(h.kid);
    if (h.alg!=="RS256" || h.crit!==undefined || h.b64!==undefined ||
        key?.type!=="public" || key.asymmetricKeyType!=="rsa" ||
        (key.asymmetricKeyDetails?.modulusLength ?? 0)<2048 ||
        !verify("RSA-SHA256",Buffer.from(header+"."+payload),key,decode(sig))) return deny();
    const c = JSON.parse(decode(payload).toString());
    const bytes = decode(encoded);
    const now = Date.now()/1000;
    if (!Number.isSafeInteger(policy.trustUntil) || !(policy.trustUntil>Date.now()) || ![c.exp,c.iat,c.nbf].every(Number.isSafeInteger) ||
        c.iat>now || c.nbf>now || c.exp<=now || c.exp-c.iat>600 ||
        c.iss!=="https://token.actions.githubusercontent.com" || c.aud!=="outpost:templates:"+sha(bytes) ||
        ![c.repository,c.repository_id,c.repository_owner_id,c.ref].every(v=>typeof v==="string" && v.length>0) ||
        c.repository!==policy.repository || c.repository_id!==policy.repositoryId ||
        c.repository_owner_id!==policy.ownerId || c.ref!==policy.ref || c.event_name!=="push" ||
        c.environment!=="outpost-templates" || c.runner_environment!=="github-hosted" ||
        !/^[0-9a-f]{40}$/.test(policy.workflowSha) || c.job_workflow_sha!==policy.workflowSha ||
        c.job_workflow_ref!==policy.workflowPath+"@"+policy.workflowSha) return deny();
    const lock = artifact(bytes);
    const m = validateManifest(artifact(body),policy.approvedLinks);
    const locales = Object.keys(lock.locales);
    if (Object.keys(lock).sort().join()!=="commit,compiler,id,locales,version" ||
        lock.id!==policy.templateId || lock.id!==m.id || lock.version!==m.version ||
        lock.compiler!==m.compiler || lock.commit!==m.commit || c.sha!==m.commit ||
        locales.length!==policy.requiredLocales.length ||
        locales.some(l=>!policy.requiredLocales.includes(l) || typeof lock.locales[l]!=="string" ||
          !/^[0-9a-f]{64}$/.test(lock.locales[l])) || lock.locales[m.locale]!==m.digest) return deny();
    return {m, expires: c.exp*1000, proof: {...policy,id:m.id, version:m.version, locale:m.locale,
      digest:m.digest, compiler:m.compiler, commit:m.commit, attestationRef:"github:"+sha(jwt)+":"+sha(bytes)}};
  } catch { return deny(); }
}

// Private adapter. Only mount behind a dedicated publisher listener and pool after review.
export async function publicationHttp(req: IncomingMessage, host: {
  policy: Policy; authority: ReturnType<typeof secureAuthAuthority>;
  limitSource(source:string): Promise<boolean>;
}) {
  let correlationId: string = randomUUID();
  try {
    const source = req.socket.remoteAddress;
    if (!(req.socket instanceof TLSSocket) || !req.socket.encrypted || !source) throw Error("unauthorized");
    if (await host.limitSource(source)!==true) throw Error("limited");
    if (req.method!=="PUT" || req.url!=="/v1/templates") throw Error("not_found");
    const get = (name:string) => {
      const list = req.headersDistinct[name] ?? [];
      if (list.length>1) throw Error("invalid");
      return list[0] ?? "";
    };
    const supplied = get("x-correlation-id");
    if (supplied && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(supplied)) throw Error("invalid");
    correlationId = supplied || correlationId;
    const token = /^Bearer (sa_[A-Za-z0-9_-]{32})$/i.exec(get("authorization"))?.[1];
    if (!token) throw Error("unauthorized");
    if (get("origin") || get("content-encoding") || get("content-type")!=="application/json") throw Error("invalid");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req.iterator({destroyOnReturn:false})) {
      size += chunk.length;
      if (size>132096) throw Error("too_large");
      chunks.push(chunk);
    }
    const {m,expires,proof} = proofFor(get("x-outpost-provenance"),get("x-outpost-lock"),
      Buffer.concat(chunks),host.policy);
    const {inserted,...receipt} = await host.authority.verify(
      {token,source,requestId:correlationId,audience:proof.audience},async (p,db)=>{
        const result = await publishTemplate(db,p,proof,m);
        if (!(Math.min(expires,proof.trustUntil)>Date.now())) return deny();
        return result;
      });
    return Response.json({correlationId,...receipt},{status:inserted?201:200,headers:{"Cache-Control":"no-store"}});
  } catch (e) {
    req.resume();
    return messageFailure(e,correlationId);
  }
}
