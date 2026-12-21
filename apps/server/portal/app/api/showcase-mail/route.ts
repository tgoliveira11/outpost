import {connectShowcase,enabled} from "@/lib/showcase-host";
import {after} from "next/server";
export const runtime = "nodejs";
let instance:ReturnType<typeof connectShowcase> | undefined;
export async function POST(request:Request) {
  const unavailable = () => new Response(null,{status:503,headers:{"Cache-Control":"no-store"}});
  if (process.env.OUTPOST_LEGACY_QUEUE==="disabled-and-drained" || !enabled() || !request.url.startsWith("https://") ||
      request.headers.get("x-forwarded-proto")!=="https") return unavailable();
  try {
    instance ??= connectShowcase().catch(()=>{instance=undefined;throw Error("Unavailable")});
    const {mail} = await instance;
    const result = await mail.post(request,{verifiedTLS:true,source:"showcase"});
    if (result.status===202) after(async()=>{
      try { await mail.flushUsage(true) } catch {console.error("Showcase usage unavailable")}
    });
    return result;
  } catch {return unavailable()}
}
