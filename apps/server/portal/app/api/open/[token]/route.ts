import {pixelDigest,pixelPrefix,postforgeProject} from "@/lib/open-pixel";
import {hosted} from "@/lib/projects";
import {controlDb} from "@/lib/secure";

export const runtime="nodejs";
export const dynamic="force-dynamic";

const transparent="R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
function image(head=false) {
  const gif=Buffer.from(transparent,"base64");
  return new Response(head?null:gif,{headers:{
    "Content-Type":"image/gif",
    "Content-Length":String(gif.length),
    "Cache-Control":"private, no-store, max-age=0",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer"
  }});
}

export function HEAD(){return image(true)}

export async function GET(req:Request) {
  try {
    if(req.method==="GET" && hosted() && req.headers.get("host")==="outpost-server.vercel.app" &&
       req.url.startsWith(pixelPrefix)){
      const token=req.url.slice(pixelPrefix.length);
      const project=token.startsWith("pf.")?postforgeProject:"outpost-showcase-v2";
      const digest=pixelDigest(token,project);
      if(digest && project===postforgeProject)
        await controlDb()`select project_mail.track_open(${project}::text,${digest}::text)`;
      else if(digest)await controlDb()`select project_mail.track_open(${digest}::text)`;
    }
  } catch {
    // Neither tracking availability nor token validity is exposed to the reader.
  }
  return image();
}
