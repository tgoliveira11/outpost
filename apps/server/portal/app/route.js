// Keep public probes independent of database readiness and storage checks.
export const dynamic = "force-dynamic"

export function GET() {
  return Response.json(
    { service: "outpost-server", status: "ok", messaging: "disabled" },
    { headers: { "Cache-Control": "no-store" } }
  )
}

export function POST() {
  return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } })
}
