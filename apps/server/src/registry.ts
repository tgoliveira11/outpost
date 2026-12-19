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
export type VerifiedPublication = Pin & Readonly<{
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
export async function publishTemplate(db: Connection, p: Principal, proof: VerifiedPublication, input: unknown) {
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
