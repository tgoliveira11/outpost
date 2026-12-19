import { acceptBound, type Command, type Keys, type Grant } from "./commands.ts";
import { bind, type Connection } from "./transaction.ts";

import type { Principal } from "./secure-auth.ts";

export type Intent = { requireApproval?: true; sender: string; command: Command; reason?: "incident" | "operator_retry" };
const scopes = new Set(["messages:send","messages:read","messages:replay","suppressions:read",
  "suppressions:write","templates:read","templates:preview","templates:publish","metrics:read","admin:manage"]);
const present = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;

/**
 * Internal use within a single open transaction, after Secure Auth verification
 * and a locked outpost_identity.resolve on this connection. The caller supplies
 * the verified principal and the configured audience, never request fields.
 * Each operation selects op_api locally. The caller owns commit or rollback
 * and must roll back on failure. Do not retain this object across transactions.
 */
export function boundAdmission(db: Connection, p: Principal, keys: Keys, audience: string) {
  async function run<T>(scope: string, sender: string,
    action: (grant: Grant, check: (recipient: unknown, template: unknown, existing?: boolean) => void, policy: Record<string,unknown>) => Promise<T>) {
    if (p?.enabled !== true || p.active !== true || !present(audience) || p.audience !== audience ||
        ![p.keyId,p.serviceAccountId,p.namespace,p.tenantId,p.applicationId,p.environment,p.grantRevision].every(present) ||
        !Number.isSafeInteger(p.expiresAt) || p.expiresAt <= Date.now()) throw new Error("unauthorized");
    if (!Array.isArray(p.scopes) || !p.scopes.every(s => scopes.has(s)) ||
        !p.scopes.includes(scope)) throw new Error("forbidden");
    const identity = { namespace: p.namespace, actor: p.serviceAccountId };
    await bind(db, "api", identity);
    const { rows: [row] } = await db.query(
      "SELECT op.current_policy($1) AS policy FROM op.namespaces WHERE namespace_id=$2 AND tenant_id=$3 AND application_id=$4 AND environment=$5",
      [p.grantRevision,p.namespace,p.tenantId,p.applicationId,p.environment]);
    const policy = row?.policy as Record<string,unknown> | undefined;
    const permanent = p.permanentShowcase === true && p.namespace === "outpost-showcase" &&
      p.audience === "outpost-showcase-mail" && p.applicationId === "outpost-showcase" &&
      p.environment === "production" && p.tenantId === "tgoliveira11" && scope === "messages:send" &&
      p.scopes.length === 1 && policy?.neverExpires === true && policy.expiresAt === null &&
      policy.account === "outpost-showcase" && policy.purpose === "showcase-identity" &&
      policy.provider === "resend" && sender === "server@mail.tgoliveira11.tech" &&
      Array.isArray(policy.scopes) && policy.scopes.length === 1;
    const deadline = permanent ? p.expiresAt : policy?.expiresAt;
    if (!policy || (p.permanentShowcase === true || policy.neverExpires === true) !== permanent ||
        policy.enabled !== true || policy.domainVerified !== true ||
        policy.serviceAccountId !== p.serviceAccountId || policy.sender !== sender || !present(sender) ||
        !present(policy.provider) || !present(policy.account) || !present(policy.purpose) ||
        !Number.isSafeInteger(deadline) || Number(deadline) <= Date.now() ||
        !Array.isArray(policy.scopes) || !policy.scopes.every(s => scopes.has(s)) ||
        !policy.scopes.includes(scope) || (scope === "messages:replay" && policy.operator !== true))
      throw new Error("forbidden");
    const ids = policy.messageIds;
    const grant: Grant = { ...identity, sender, scopes: [scope], provider: policy.provider,
      account: policy.account, purpose: policy.purpose, policyRevision: p.grantRevision,
      lane: "standard", permits: id => Array.isArray(ids) && ids.includes(id) };
    const check = (recipient: unknown, template: unknown, existing = false) => {
      if (!present(recipient) || recipient !== policy.recipientMac ||
          !(template === null || present(template)) || template !== policy.templateDigest)
        throw new Error(existing ? "not_found" : "forbidden");
    };
    const result = await action(grant, check, policy);
    if (Math.min(p.expiresAt, Number(deadline)) <= Date.now()) throw new Error("unauthorized");
    return result;
  }
  async function resource(grant: Grant, id: string) {
    const { rows: [r] } = await db.query(
      `SELECT m.state,m.recipient_mac,m.template_digest,
        m.created_by_service = $7 AS owned
       FROM op.messages m WHERE m.namespace_id=$1 AND m.id=$2 AND m.sender=$3
        AND m.provider=$4 AND m.account=$5 AND m.purpose=$6`,
      [grant.namespace,id,grant.sender,grant.provider,grant.account,grant.purpose,grant.actor]);
    if (!r || (!grant.permits(id) && !r.owned)) throw new Error("not_found");
    return r;
  }
  return {
    status: (sender: string, id: string) => run("messages:read", sender, async (g,check) => {
      const r = await resource(g,id);
      check(r.recipient_mac,r.template_digest,true);
      return { messageId: id, state: r.state };
    }),
    submit: (intent: Intent) => {
      const { sender } = intent;
      let { command: c, reason } = intent;
      return run("messages:" + c.operation, sender, async (g,check,policy) => {
        // Managed mutations must pass through the independent review gateway.
        if (p.audience === "outpost-mcp" || policy.humanReview === true || policy.agentManaged === true) throw Error("forbidden");
        if (c.operation === "send") {
          // The authenticated grant selects the exact digest. Clients supply only coordinates.
          const digest = policy.templateDigest;
          if (c.prepared.registered) {
            if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) throw new Error("forbidden");
            const links = policy.approvedTemplateLinks ?? [];
            if (!Array.isArray(links) || !links.every(link => typeof link === "string")) throw new Error("forbidden");
            c = {...c, prepared:{...c.prepared, templateDigest:digest, approvedTemplateLinks:[...links]}};
          } else if (c.prepared.templateDigest !== undefined) throw new Error("forbidden");
          check(c.prepared.recipientMac,c.prepared.templateDigest ?? null);
        } else {
          if (intent.requireApproval) {
            const a = policy.replayApproval as Record<string,unknown> | undefined;
            if (!a || a.target !== c.target || a.key !== c.key || !g.permits(c.target) ||
                !Number.isSafeInteger(a.generation) || Number(a.generation) < 1 ||
                (a.reason !== "incident" && a.reason !== "operator_retry")) throw new Error("not_found");
            reason = a.reason;
            c = {...c, clearedGeneration: Number(a.generation)};
          }
          if (reason !== "incident" && reason !== "operator_retry") throw new Error("forbidden");
          if (!g.permits(c.target)) throw new Error("not_found");
          const r = await resource(g,c.target);
          check(r.recipient_mac,r.template_digest,true);
        }
        const receipt = await acceptBound(db,keys,g,c, async id => {
          if (c.operation === "replay" && !g.permits(id)) throw new Error("not_found");
          const r = await resource(g,id);
          check(r.recipient_mac,r.template_digest,true);
        });
        if (c.operation === "replay" && !("deduplicated" in receipt)) {
          await db.query(
            "INSERT INTO op.audit(namespace_id,id,actor,reason,correlation) VALUES ($1,gen_random_uuid(),$2,$3,$4)",
            [g.namespace,g.actor,"replay:"+reason,c.correlation]);
        }
        return receipt;
      });
    },
  };
}
