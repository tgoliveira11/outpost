import { createHash, createHmac, randomUUID } from "node:crypto";

const notices = new Map([
  ["New sign-in to Outpost", "sign-in"],
  ["Your Outpost password was changed", "password-changed"],
  ["Two-factor authentication disabled on Outpost", "two-factor-disabled"],
  ["Your Outpost email address was changed", "email-changed"],
]);
type Mail = { to: string; subject: string; text?: string | null };
function deny(): never { throw Error("Showcase mail unavailable"); }

export function intent(mail: Mail, admin: string, account?: {status:string; verified:unknown}) {
  if (!admin || mail.to.trim().toLowerCase() !== admin || account?.status !== "active") deny();
  const verify = mail.subject === "Verify your email — Outpost";
  if (!verify && !account.verified) deny();
  const kind = notices.get(mail.subject);
  if (kind) return { kind };
  if (!verify && mail.subject !== "Reset your password — Outpost") deny();
  const path = verify ? "verify-email" : "reset-password";
  const prefix = "https://outpost.tgoliveira11.tech/" + path + "?token=";
  const links = mail.text?.split("\n").filter(line=>line.includes("://"));
  if (links?.length !== 1 || !links[0]?.startsWith(prefix)) deny();
  const token = links[0].slice(prefix.length);
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token) || Buffer.from(token,"base64url").toString("base64url") !== token) deny();
  return {kind:verify ? "verify" : "reset",token};
}

export function projectMode() {
  const mode = process.env.OUTPOST_SHOWCASE_MODE;
  if (mode !== undefined && mode !== "legacy" && mode !== "project") deny();
  return mode === "project";
}

export async function enqueue(message: ReturnType<typeof intent>, key: string, from?:{email:string;name?:string}) {
  const project = projectMode();
  const eventKey = project ? process.env.OUTPOST_EVENT_KEY : key;
  if (!eventKey || (project && (from || !/^sa_[\w-]{32}$/.test(key) ||
      !/^[\w-]{43,128}$/.test(eventKey) || eventKey === key))) deny();
  let tokenDigest: string | undefined;
  let id: string;
  if ("token" in message && message.token) {
    if (project) {
      const secret = process.env.NEXTAUTH_SECRET?.trim();
      if (!secret) deny();
      tokenDigest = createHash("sha256").update(secret+":"+message.token).digest("hex");
    }
    const bytes = createHmac("sha256", eventKey).update("outpost/showcase/v1/"+message.kind+"/"+message.token).digest();
    bytes[6] = (bytes[6]! & 15) | 128;
    bytes[8] = (bytes[8]! & 63) | 128;
    const hex = bytes.subarray(0,16).toString("hex");
    id = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
    bytes.fill(0);
  } else id = randomUUID();
  try {
    const response = await fetch(project ? "https://outpost-server.vercel.app/api/v1/messages" :
      "https://outpost-server.vercel.app/api/showcase-mail", {
      method:"POST", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(8000),
      headers:{"Content-Type":"application/json", Authorization:"Bearer "+key,"Idempotency-Key":id},
      body:JSON.stringify(project ? {...message,tokenDigest} : {...message,from}),
    });
    await response.body?.cancel();
    if (response.status !== 202 && !(project && response.status === 200)) deny();
  } catch { deny(); }
}
