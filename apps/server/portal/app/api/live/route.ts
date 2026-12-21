// Process availability only. /api/health remains the deep readiness check.
export const dynamic="force-dynamic";
export function GET(){
  return new Response(null,{status:204,headers:{"Cache-Control":"no-store"}});
}
