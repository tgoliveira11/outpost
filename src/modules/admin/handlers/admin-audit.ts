import type { OutpostAdminServices } from "../create-admin-services.js";
import { requireAdmin, AdminDisabledError } from "../lib/require-admin.js";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function handleAdminError(error: unknown, endpoint: string): Response {
  if (error instanceof AdminDisabledError) {
    return json({ error: "not_found" }, 404);
  }
  if (error instanceof Error && error.name === "AdminForbiddenError") {
    return json({ error: "forbidden", message: error.message }, 403);
  }
  console.error(endpoint, error);
  return json({ error: "internal_error" }, 500);
}

async function adminAuditGet(request: Request, services: OutpostAdminServices) {
  try {
    await requireAdmin(services.admin.enabled, services.requireAdmin, request);
    const messageId = new URL(request.url).searchParams.get("messageId")?.trim();
    if (!messageId) {
      return json({ error: "messageId query parameter is required" }, 400);
    }

    const events = await services.outpost.deps.audit.listForMessage(messageId);
    return json({
      messageId,
      events: events.map((e) => ({
        id: e.id,
        messageId: e.messageId,
        eventType: e.eventType,
        actor: e.actor,
        detail: e.detail,
        at: e.at.toISOString(),
      })),
    });
  } catch (error) {
    return handleAdminError(error, "GET /api/outpost/admin/audit");
  }
}

export function createGetHandler(services: OutpostAdminServices) {
  return (request: Request) => adminAuditGet(request, services);
}
