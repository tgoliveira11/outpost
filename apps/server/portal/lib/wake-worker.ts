import {createHash} from "node:crypto";
import {getVercelOidcToken} from "@vercel/oidc";

const target="https://outpost-worker.vercel.app/api/showcase";

// Best effort. A warm request has no delivery capability and never carries a hint.
let lastWarm=0;
export function warmWorker(){
  if(Date.now()-lastWarm<45000)return;
  lastWarm=Date.now();
  return notify({warm:true});
}
export function wakeWorker(hint?:string){return notify({hint})}

async function notify(options:{hint?:string}|{warm:true}){
  if(process.env.VERCEL_ENV!=="production")return;
  try {
    const body=JSON.stringify({expires:Date.now()+15000,...options});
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
