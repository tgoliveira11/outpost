import {createHash} from "node:crypto";
import {getVercelOidcToken} from "@vercel/oidc";

const target="https://outpost-worker.vercel.app/api/showcase";

export async function wakeWorker(){
  if(process.env.VERCEL_ENV!=="production")return;
  try {
    const body=JSON.stringify({expires:Date.now()+15000});
    const token=await getVercelOidcToken({
      audience:target,jti:createHash("sha256").update(body).digest("hex"),
      signal:AbortSignal.timeout(5000)
    });
    const response=await fetch(target,{
      method:"POST",body,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(25000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+token}
    });
    if(response.status!==204)console.warn("Worker wake declined",response.status);
  }catch{console.warn("Worker wake unavailable")}
}
