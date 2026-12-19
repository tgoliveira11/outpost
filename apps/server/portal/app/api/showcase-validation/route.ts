import {createHash,timingSafeEqual} from "node:crypto";
import {connectShowcase,enabled} from "@/lib/showcase-host";
export const runtime = "nodejs";

export async function POST(request:Request) {
  const response = (status:number) => new Response(null,{status,headers:{"Cache-Control":"no-store"}});
  const expected = process.env.SHOWCASE_VALIDATION_SHA256 ?? "";
  const expires = Number(process.env.SHOWCASE_VALIDATION_EXPIRES);
  const nonce = request.headers.get("x-outpost-validation") ?? "";
  const token = /^Bearer (sa_[\w-]{32})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!enabled() || request.url!=="https://outpost-server.vercel.app/api/showcase-validation" ||
      request.headers.get("x-forwarded-proto")!=="https" || request.headers.has("origin") ||
      request.headers.has("transfer-encoding") || (request.headers.get("content-length")??"0")!=="0" ||
      !token || !Number.isSafeInteger(expires) || expires <= Date.now() || expires > Date.now()+900000 ||
      !/^[0-9a-f]{64}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(expected) ||
      !timingSafeEqual(createHash("sha256").update(nonce).digest(),Buffer.from(expected,"hex"))) return response(403);
  try {
    const {mail,close}=await connectShowcase();
    try {
      const receipt=await mail.validateOnce({verifiedTLS:true,source:"operator",token});
      try { await mail.flushUsage(true) } catch { console.error("Showcase usage unavailable") }
      return "deduplicated" in receipt ? response(409) : Response.json({id:receipt.messageId},{status:202,headers:{"Cache-Control":"no-store"}});
    } finally {await close()}
  } catch {return response(503)}
}
