import {controlDb} from "@/lib/secure";
import {receiveResend} from "../../../../runtime/src/resend-events.ts";

export const runtime="nodejs";
export async function POST(req:Request) {
  if(process.env.VERCEL_ENV!=="production" ||
     process.env.VERCEL_PROJECT_ID!=="prj_0zkKIErG8DPoqUAqwQsy564kKST3" ||
     req.url!=="https://outpost-server.vercel.app/api/webhooks/resend") return new Response(null,{status:404});
  return receiveResend(req,process.env.RESEND_WEBHOOK_SECRET,async fact=>{
    const sql=controlDb();
    await sql`select outpost_control_plane.resend_event(
      ${fact.eventId},${fact.receiptId},${fact.kind},${fact.occurredAt}::timestamptz)`;
  });
}
