import { checkBroker } from "@/lib/service-vault";

export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    return Response.json(await checkBroker(), { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
