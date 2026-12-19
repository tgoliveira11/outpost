import { z } from "zod";
import { sameSite, reject } from "@/app/api/guard";
import { validProof } from "@/app/admin/revocation-proof";
import { controlDb, requireOwner, secureAuth } from "@/lib/secure";
import { mcpEnabled, mcpPurpose } from "@/lib/mcp-control";
import { mcpKeys } from "@/runtime/src/mcp-keys";
import { scopes } from "@/app/admin/mcp-clients/scopes";

const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({
    action: z.literal("create"), grantId: z.uuid(), label: z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/),
    scopes: z.array(z.enum(scopes)).min(1).max(scopes.length).refine(s => new Set(s).size === s.length),
    confirmed: z.literal(true),
  }),
  z.strictObject({ action: z.literal("revoke"), id: z.uuid(), confirmed: z.literal(true) }),
]);

export async function POST(req: Request) {
  try {
    if (!mcpEnabled() || !sameSite(req) || req.headers.get("content-type") !== "application/json") return reject();
    const input = command.safeParse(await req.json().catch(() => null));
    if (!input.success) return reject(400);
    const owner = await requireOwner(true);
    if (!owner?.mfaEnabled || !validProof(owner, mcpPurpose, req.headers.get("x-outpost-csrf") ?? "")) return reject();
    const result = await mcpKeys(controlDb(), secureAuth.config, owner, input.data);
    const current = await requireOwner(true);
    if (!current?.mfaEnabled || current.id !== owner.id || current.sessionId !== owner.sessionId ||
        !mcpEnabled()) return reject();
    return Response.json({
      projects: result.projects.map(({grantId, applicationId, environment, namespace}) =>
        ({grantId, applicationId, environment, namespace})),
      clients: result.clients.map(({id, grantId, label, scopes, expiresAt}) =>
        ({id, grantId, label, scopes, expiresAt})),
      secret: input.data.action === "create" ? result.secret : undefined,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return reject(503);
  }
}
