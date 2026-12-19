import { headers, resolveSender, type Headers, type SenderPolicy } from "./senders.ts";
import { createHash, randomUUID } from "node:crypto";
import { bind } from "./transaction.ts";
import { boundAdmission } from "./bound-admission.ts";
import type { Keys } from "./commands.ts";
import { destinationDomainMac } from "./routing.ts";
import type { Principal, showcaseAuthority } from "./secure-auth.ts";

const audience = "outpost-showcase-mail";
const notices = new Set(["sign-in","password-changed","two-factor-disabled","email-changed","rotation-check"]);
type Binding = Pick<Principal,"tenantId"|"applicationId"|"environment"|"namespace"|"serviceAccountId">;
type Host = Binding & {
  authority: Parameters<typeof showcaseAuthority>;
  account: string;
  admin: string;
  sender: string;
  keys: Keys;
  domainKey: Uint8Array;
  destination(mailbox:string): {recipientMac:string;accountMac:string};
  enabled():boolean;
};
type Transport = {verifiedTLS:boolean; source:string; token:string};
type Notice = Headers & {kind:string; token?:string};

export function readNotice(bytes:Uint8Array): Notice {
  if (bytes.byteLength > 768) throw Error("invalid");
  const raw = Buffer.from(bytes).toString("utf8");
  let value;
  try { value = JSON.parse(raw); } catch { throw Error("invalid"); }
  const {kind,token} = value ?? {};
  const link = kind === "verify" || kind === "reset";
  if (link ? typeof token !== "string" || !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token) : !notices.has(kind))
    throw Error("invalid");
  const notice = {kind,...(link?{token}:{}),...headers(value)};
  // Exact wire representation excludes duplicate properties, alternate encodings and overrides.
  if (JSON.stringify(notice) !== raw) throw Error("invalid");
  return notice;
}

// A short-lived operator permit binds one idempotency key to one permanent credential.
// The command ledger retains the identifier well beyond the permit lifetime.
export function requireRotationPermit(p:Pick<Principal,"keyId"|"permanentShowcase">,key:string) {
  const permits = (process.env.SHOWCASE_ROTATION_CHECK ?? "").split(",");
  const hash=createHash("sha256").update(key).digest("hex");
  const permit=permits.find(entry=>entry.split(":")[1]===hash)??"";
  const [id,digest,until="",...extra]=permit.split(":");
  const now=Date.now();
  if(extra.length || p.permanentShowcase!==true || !id || id!==p.keyId ||
     !/^\d{13}$/.test(until) || Number(until)<=now || Number(until)>now+1800000 ||
     hash!==digest) throw Error("forbidden");
}

export function requireShowcaseBinding(p:Principal, host:Binding) {
  const fields = ["tenantId","applicationId","environment","namespace","serviceAccountId"] as const;
  if (host.namespace !== "outpost-showcase" || fields.some(k => !host[k]?.trim() || p[k] !== host[k]) || p.audience !== audience ||
      p.scopes.length !== 1 || p.scopes[0] !== "messages:send") throw Error("forbidden");
}

export async function showcaseMail(host:Host) {
  const ready = () => {
    if (host.enabled() !== true || !host.account.trim() || !host.sender.trim() || !/^[^@\s,;<>]+@[^@\s,;<>]+$/.test(host.admin))
      throw Error("unavailable");
  };
  ready();
  const {showcaseAuthority} = await import("./secure-auth.ts");
  const authority = showcaseAuthority(...host.authority);

  async function enqueue(t:Transport,key:string,notice:Notice) {
    ready();
    if (t.verifiedTLS !== true || !t.source.trim()) throw Error("unauthorized");
    const requestId = randomUUID();
    return authority.verify({token:t.token,source:t.source,requestId,audience},async (p,db) => {
      ready();
      requireShowcaseBinding(p,host);
      if(notice.kind==="rotation-check") requireRotationPermit(p,key);
      await bind(db,"api",{namespace:p.namespace,actor:p.serviceAccountId});
      const {rows:[row]} = await db.query("SELECT op.current_policy($1) AS policy,op.sender_policy($1) AS senders",[p.grantRevision]);
      const policy = row?.policy as Record<string,unknown> | undefined;
      if (policy?.provider !== "resend" || policy.account !== host.account ||
          policy.purpose !== "showcase-identity") throw Error("forbidden");
      const resolved=resolveSender(row?.senders as SenderPolicy,notice);
      const {kind,token}=notice;
      const canonicalRequest = Buffer.from(JSON.stringify({format:"showcase-mail-v2",to:host.admin,kind,token,...resolved}));
      try {
        const {recipientMac,accountMac} = host.destination(host.admin);
        if (!recipientMac?.trim() || !accountMac?.trim()) throw Error("unavailable");
        const receipt = await boundAdmission(db,p,host.keys,audience).submit({
          sender:host.sender,command:{operation:"send",key,correlation:requestId,canonicalRequest,
            prepared:{recipientMac,accountMac,domainMac:destinationDomainMac(host.admin,host.domainKey),
              expiresAt:new Date(Date.now()+300000)}}});
        ready();
        return receipt;
      } finally { canonicalRequest.fill(0); }
    });
  }

  return {
    flushUsage:authority.flushUsage,
    // Trusted operator only. Never dispatch this method from a request field.
    validateOnce:(t:Transport) => enqueue(t,"showcase_validation_v1",{kind:"validation"}),
    async post(req:Request,transport:Omit<Transport,"token">) {
      const response = (status:number) => new Response(null,{status,headers:{"Cache-Control":"no-store"}});
      if (req.method !== "POST") return response(405);
      if (req.url !== "https://outpost-server.vercel.app/api/showcase-mail" ||
          transport.verifiedTLS !== true || req.headers.has("origin") || req.headers.has("content-encoding"))
        return response(403);
      if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers.get("content-type") ?? ""))
        return response(415);
      const token = /^Bearer (sa_[\w-]{32})$/.exec(req.headers.get("authorization") ?? "")?.[1];
      if (!token) return response(401);
      const key = req.headers.get("idempotency-key") ?? "";
      if (!/^[a-f\d]{8}-[a-f\d]{4}-[48][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(key) || !req.body)
        return response(400);
      try {
        const reader = req.body.getReader();
        const bytes = Buffer.alloc(768);
        let length = 0;
        for (;;) {
          const {value,done} = await reader.read();
          if (done) break;
          if (length + value.length > bytes.length) {await reader.cancel();return response(413);}
          bytes.set(value,length);
          length += value.length;
        }
        await enqueue({...transport,token},key,readNotice(bytes.subarray(0,length)));
        return response(202);
      } catch (e) {
        const statuses = new Map([["invalid",400],["unauthorized",401],["forbidden",403],
          ["conflict",409],["limited",429]]);
        return response(e instanceof Error ? statuses.get(e.message) ?? 503 : 503);
      }
    },
  };
}
