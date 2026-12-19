import { storageStatus } from "../../../runtime/src/seal.mjs"
import { healthy } from "../../../runtime/api/health.js"
export const dynamic = "force-dynamic"
export const maxDuration = 25
export async function GET(){
  const ok = await healthy()
  return Response.json({service:"outpost-server", status:ok?"ok":"unavailable", messaging:"disabled"},
    {status:ok?200:503,headers:{"Cache-Control":"no-store","X-Outpost-Storage":ok ? storageStatus() : "blocked"}})
}
export function POST(){
  return new Response(null,{status:405,headers:{Allow:"GET, HEAD","Cache-Control":"no-store"}})
}
