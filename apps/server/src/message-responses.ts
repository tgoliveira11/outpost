import { randomUUID } from "node:crypto";
import type { Receipt } from "./commands.ts";

export const errorStatus = Object.freeze({
  invalid: 400, unauthenticated: 401, forbidden: 403, not_found: 404, conflict: 409,
  too_large: 413, unprocessable: 422, limited: 429, internal: 500, unavailable: 503,
});
export const messageStates = Object.freeze([
  "queued", "sending", "sent", "delivered", "bounced", "complained", "failed", "suppressed", "expired",
] as const);
type Code = keyof typeof errorStatus;
const uuid = (value: unknown): value is string => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function json(status: number, body: object) {
  return Response.json(body, { status, headers: {
    "Cache-Control": "no-store", "X-Trace-Id": randomUUID(), "X-Content-Type-Options": "nosniff",
  } });
}

export function messageFailure(error: unknown, correlationId: string) {
  const reason = error instanceof Error ? error.message : "";
  const code: Code = reason === "unauthorized" ? "unauthenticated" :
    Object.hasOwn(errorStatus, reason) ? reason as Code : "internal";
  return json(errorStatus[code], { code, correlationId, retryable: code === "limited" || code === "unavailable" });
}

// Only the trusted host supplies operations. A write must resolve after admission commits.
type Operation =
  | { kind: "write"; commit(): Promise<Receipt> }
  | { kind: "status"; read(): Promise<{ messageId: string; state: unknown }> };

export async function messageResponse(operation: Operation, correlation?: string): Promise<Response> {
  if (correlation !== undefined && !uuid(correlation)) return messageFailure(new Error("invalid"), randomUUID());
  const correlationId = correlation ?? randomUUID();
  try {
    if (operation.kind === "status") {
      const { messageId, state } = await operation.read();
      if (!uuid(messageId) || !messageStates.some(s => s === state)) throw new Error("internal");
      return json(200, { messageId, correlationId, state });
    }
    const receipt = await operation.commit();
    const ids = { messageId: receipt.messageId, correlationId: receipt.correlationId };
    if (!uuid(ids.messageId) || !uuid(ids.correlationId)) throw new Error("internal");
    if ("deduplicated" in receipt) {
      if (receipt.deduplicated !== true) throw new Error("internal");
      return json(200, { ...ids, deduplicated: true });
    }
    if (receipt.state !== "queued") throw new Error("internal");
    return json(202, { ...ids, state: "queued" });
  } catch (error) {
    return messageFailure(error, correlationId);
  }
}
