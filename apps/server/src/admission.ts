import { acceptBound, type Command, type Keys, type Grant } from "./commands.ts";
import { bind, type Connection } from "./transaction.ts";

import { secureAuthAuthority } from "./secure-auth.ts";

type Transport = { token: string; source: string; requestId: string; verifiedTLS: boolean };
type Host = {
  keys: Keys; audience: string;
  authority: Parameters<typeof secureAuthAuthority>;
  enabled(): boolean;
};
type Intent = { sender: string; command: Command; reason?: "incident" | "operator_retry" };
const scopes = new Set(["messages:send","messages:read","messages:replay","suppressions:read",
  "suppressions:write","templates:read","templates:preview","templates:publish","metrics:read","admin:manage"]);
const present = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;

// Internal command boundary. Only a trusted TLS host supplies transport and prepared content.
export function centralAdmission(host: Host) {
  function enabled() {
    if (host.enabled() !== true || !present(host.audience)) throw new Error("unavailable");
  }
  enabled();
  const authority = secureAuthAuthority(...host.authority);
  async function run<T>(transport: Transport, scope: string, sender: string,
    action: (db: Connection, grant: Grant, check: (recipient: unknown, template: unknown, existing?: boolean) => void) => Promise<T>) {
    enabled();
    if (transport.verifiedTLS !== true || !present(transport.token) ||
        !present(transport.source) || !present(transport.requestId)) throw new Error("unauthorized");
    return authority.verify({ token: transport.token, source: transport.source,
      requestId: transport.requestId, audience: host.audience }, async (p, db) => {
      enabled();
      if (p?.enabled !== true || p.active !== true || p.audience !== host.audience ||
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
      if (!policy || policy.enabled !== true || policy.domainVerified !== true ||
          policy.serviceAccountId !== p.serviceAccountId || policy.sender !== sender || !present(sender) ||
          !present(policy.provider) || !present(policy.account) || !present(policy.purpose) ||
          !Number.isSafeInteger(policy.expiresAt) || Number(policy.expiresAt) <= Date.now() ||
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
      const result = await action(db, grant, check);
      enabled();
      if (Math.min(p.expiresAt, Number(policy.expiresAt)) <= Date.now()) throw new Error("unauthorized");
      return result;
    });
  }
  async function resource(db: Connection, grant: Grant, id: string) {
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
    status: (t: Transport, sender: string, id: string) => run(t, "messages:read", sender, async (db,g,check) => {
      const r = await resource(db,g,id);
      check(r.recipient_mac,r.template_digest,true);
      return { messageId: id, state: r.state };
    }),
    submit: (t: Transport, intent: Intent) => {
      const { command: c, sender, reason } = intent;
      return run(t, "messages:" + c.operation, sender, async (db,g,check) => {
        if (c.operation === "send") {
          check(c.prepared.recipientMac,c.prepared.templateDigest ?? null);
        } else {
          if (reason !== "incident" && reason !== "operator_retry") throw new Error("forbidden");
          if (!g.permits(c.target)) throw new Error("not_found");
          const r = await resource(db,g,c.target);
          check(r.recipient_mac,r.template_digest,true);
        }
        const receipt = await acceptBound(db,host.keys,g,c, async id => {
          if (c.operation === "replay" && !g.permits(id)) throw new Error("not_found");
          const r = await resource(db,g,id);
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
