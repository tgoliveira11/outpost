import { destinationDomainMac } from "./routing.ts";
import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { TLSSocket } from "node:tls";
import type { centralAdmission } from "./admission.ts";
import { messageFailure } from "./message-responses.ts";

type Admission = Pick<ReturnType<typeof centralAdmission>, "statusResponse" | "submitResponse">;
type Host = {
  admission: Admission;
  // Configured by the host for one sender, never resolved from a client address.
  sender: string;
  senderId: string;
  maxLifetimeMs: number;
  limitSource(source: string): Promise<boolean>;
  domainKey: Uint8Array;
  destination(mailbox: string): {recipientMac: string; accountMac: string};
};
const invalid = (): never => { throw new Error("invalid"); };
const max = 96 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const names = new Set(["to","senderId","expiresAt","scheduledAt","kind","subject","html","text"]);

// Raw v0.4 is a flat record of strings. Parse each key before insertion so escaped
// aliases cannot overwrite one another. Reject nested values at the first token.
function raw(bytes: Buffer): Record<string,string> {
  let s: string;
  try { s = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { return invalid(); }
  const token = /[ \t\r\n]*("(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|[{}:,])/y;
  const next = () => token.exec(s)?.[1] ?? invalid();
  function string(t: string): string {
    if (!t.startsWith('"')) return invalid();
    const value: string = JSON.parse(t);
    if (!value || /[\uD800-\uDFFF]/u.test(value)) return invalid();
    return value;
  }
  const fields = new Map<string,string>();
  if (next() !== "{") return invalid();
  for (;;) {
    const key = string(next());
    if (!names.has(key) || fields.has(key) || next() !== ":") return invalid();
    fields.set(key, string(next()));
    const end = next();
    if (end === "}") break;
    if (end !== ",") return invalid();
  }
  if (/[^ \t\r\n]/.test(s.slice(token.lastIndex))) return invalid();
  return Object.fromEntries([...fields].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
}

function instant(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return invalid();
  const date = new Date(value);
  if (!Number.isFinite(+date) || date.toISOString().slice(0,19) !== value.slice(0,19)) return invalid();
  return date;
}

function prepare(bytes: Buffer, host: Host) {
  const x = raw(bytes);
  const {to,senderId,subject,html,text} = x;
  if (x.kind !== "raw" || !senderId || !/^[a-z][a-z0-9_-]{0,63}$/.test(senderId) ||
      !to || to.length > 254 || !/^[A-Za-z0-9!#$%&'*+/=?^_{}|~.-]{1,64}@[A-Za-z0-9.-]+$/.test(to) ||
      /^\.|\.\.|\.@/.test(to) || !to.includes("@") ||
      !to.split("@")[1]?.includes(".") || to.split("@")[1]?.split(".").some(
        p => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p)) ||
      !subject || [...subject].length > 200 || /[\x00-\x1f\x7f]/.test(subject) ||
      (!html && !text) || !x.expiresAt) return invalid();
  if (senderId !== host.senderId) throw new Error("forbidden");
  // Restrict raw markup to passive formatting. No attributes, links, embedded content or CSS.
  if ((html && /[<>]/.test(html.replace(/<\/?(?:p|b|i|strong|em|br|ul|ol|li|h[1-6])\s*\/?>/gi,""))) ||
      Buffer.byteLength(html ?? "") + Buffer.byteLength(text ?? "") > 65536 ||
      [html,text].some(v => v && /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))) throw new Error("unprocessable");
  const expiresAt = instant(x.expiresAt);
  const dueAt = x.scheduledAt ? instant(x.scheduledAt) : undefined;
  const now = Date.now();
  if (!Number.isSafeInteger(host.maxLifetimeMs) || host.maxLifetimeMs <= 0 ||
      +expiresAt <= now || +expiresAt > now + host.maxLifetimeMs || (dueAt && dueAt >= expiresAt))
    throw new Error("unprocessable");
  return { canonicalRequest: Buffer.from(JSON.stringify(x)),
    prepared: { ...host.destination(to), domainMac: destinationDomainMac(to,host.domainKey), expiresAt, dueAt } };
}

async function read(req: IncomingMessage, cap: number) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    length += chunk.length;
    if (length > cap) { req.resume(); throw new Error(cap ? "too_large" : "invalid"); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

// Mount only on a trusted TLS listener retaining raw header multiplicity.
export async function messageHttp(req: IncomingMessage, host: Host): Promise<Response> {
  let correlation: string = randomUUID();
  try {
    const source = req.socket.remoteAddress;
    if (!(req.socket instanceof TLSSocket) || !req.socket.encrypted || !source) throw new Error("unauthorized");
    if (await host.limitSource(source) !== true) throw new Error("limited");
    const header = (name: string) => {
      const values = req.headersDistinct[name] ?? [];
      if (values.length > 1) return invalid();
      return values[0];
    };
    const supplied = header("x-correlation-id");
    if (supplied !== undefined) {
      if (!uuid.test(supplied)) return invalid();
      correlation = supplied;
    }
    const token = /^Bearer (sa_[a-zA-Z0-9_-]{32})$/i.exec(header("authorization") ?? "")?.[1];
    if (!token) throw new Error("unauthorized");
    const transport = { token, requestId: randomUUID(), source, verifiedTLS: true };
    if (header("content-encoding") || header("origin")) return invalid();
    const path = /^\/v1\/messages(?:\/([^/?#]+)(\/replays)?)?$/.exec(req.url ?? "");
    const id = path?.[1];
    if (!path || (id && !uuid.test(id))) throw new Error("not_found");
    const key = header("idempotency-key");
    const media = header("content-type");
    if (req.method === "GET" && id && !path[2]) {
      await read(req,0);
      return await host.admission.statusResponse(transport,host.sender,id,correlation);
    }
    if (req.method !== "POST" || (id && !path[2])) throw new Error("not_found");
    if (!key || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) return invalid();
    if (id) {
      await read(req,0);
      return await host.admission.submitResponse(transport,{ sender:host.sender, requireApproval:true,
        command:{operation:"replay",key,correlation,target:id,clearedGeneration:0} });
    }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(media ?? "")) return invalid();
    if (Number(header("content-length")) > max) throw new Error("too_large");
    const body = await read(req,max);
    try {
      const payload = prepare(body,host);
      try {
        return await host.admission.submitResponse(transport,{sender:host.sender,
          command:{operation:"send",key,correlation,...payload}});
      } finally { payload.canonicalRequest.fill(0); }
    } finally { body.fill(0); }
  } catch (e) {
    req.resume();
    return messageFailure(e,correlation);
  }
}
