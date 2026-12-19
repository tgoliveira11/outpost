import { randomUUID } from "node:crypto";
import { bind, transaction, type Pool } from "./transaction.ts";

type Raw = { rawBody: string; headers: Record<string, string | string[] | undefined> };
type Event = {
  provider: string; providerEventId?: string; providerMessageId: string;
  type: "opened" | "delivered" | "failed" | "bounced" | "complained";
  isHardBounce?: boolean; verifiedAt?: Date; occurredAt?: Date;
};

// One configured adapter + secret per endpoint. Never take the account from the body.
export type Endpoint = {
  account: string;
  provider: { name: string; verifyWebhook(raw: Raw): Promise<Event | null> };
};
type Key = { provider: string; account: string; eventId: string };

export async function ingest(pool: Pool, endpoint: Endpoint, raw: Raw) {
  if (Buffer.byteLength(raw.rawBody, "utf8") > 256 * 1024) throw new Error("too_large");
  const event = await endpoint.provider.verifyWebhook(raw);
  if (!event || event.type === "opened") return "ignored";
  const time = (event.verifiedAt ?? event.occurredAt)?.getTime() ?? NaN;
  if (!["delivered", "failed", "bounced", "complained"].includes(event.type) ||
      typeof event.providerEventId !== "string" || !event.providerEventId || event.providerEventId.length > 256 ||
      typeof event.providerMessageId !== "string" || !event.providerMessageId || event.providerMessageId.length > 256 ||
      (event.isHardBounce !== undefined && typeof event.isHardBounce !== "boolean") ||
      event.provider !== endpoint.provider.name ||
      !Number.isFinite(time) || Math.abs(Date.now() - time) > 300_000) throw new Error("invalid callback");
  return settle(pool, {
    provider: endpoint.provider.name, account: endpoint.account, eventId: event.providerEventId,
  }, { receipt: event.providerMessageId, kind: event.type === "bounced" && event.isHardBounce
    ? "hard_bounce" : event.type });
}

// Recovery reads only previously verified facts. Pending callbacks can precede the receipt.
export function reconcile(pool: Pool, key: Key) {
  return settle(pool, key);
}

function settle(pool: Pool, key: Key, incoming?: { receipt: string; kind: string }) {
  return transaction(pool, "mapper", undefined, async db => {
    const ids = [key.provider, key.account, key.eventId];
    if (incoming) {
      await db.query(
        `INSERT INTO op.events(provider,account,event_id,receipt_id,kind,disposition)
         VALUES ($1,$2,$3,$4,$5,'pending') ON CONFLICT DO NOTHING`,
        [...ids, incoming.receipt, incoming.kind]);
    }
    const { rows: [event] } = await db.query(
      `SELECT receipt_id,kind,disposition,conflicted FROM op.events
       WHERE provider=$1 AND account=$2 AND event_id=$3 FOR UPDATE`, ids);
    if (!event) throw new Error("not_found");
    if (incoming && (incoming.receipt !== event.receipt_id || incoming.kind !== event.kind)) {
      // Never replace the first verified identity or apply the conflicting event.
      await db.query(
        `UPDATE op.events SET conflicted=true
         WHERE provider=$1 AND account=$2 AND event_id=$3`, ids);
      return "conflict";
    }
    if (event.conflicted) return "conflict";
    if (event.disposition !== "pending") return "duplicate";
    const receipt = [key.provider, key.account, event.receipt_id];
    const { rows: [mapping] } = await db.query("SELECT * FROM op.resolve_receipt($1,$2,$3)", receipt);
    if (!mapping) return "pending";
    const namespace = String(mapping.namespace_id);
    const actor = "callback";
    await bind(db, "callback", { namespace, actor });
    const { rows: [message] } = await db.query(
      `SELECT generation,state,recipient_mac,correlation,purpose FROM op.messages
       WHERE namespace_id=$1 AND id=$2 FOR UPDATE`, [namespace, mapping.message_id]);
    if (!message) throw new Error("receipt mismatch");
    const kind = String(event.kind);
    const block = kind === "hard_bounce" || kind === "complained";
    if (block) {
      await db.query("SELECT op.block_account($1,$2,$3,$4)", [...receipt, kind]);
      await db.query(
        `INSERT INTO op.suppressions(namespace_id,purpose,recipient_mac,reason)
         VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [namespace, message.purpose, message.recipient_mac, kind]);
    }
    const next = kind === "hard_bounce" ? "bounced" : kind;
    const prior = String(message.state);
    const eligible = message.generation === mapping.generation &&
      (["sent", "sending"].includes(prior) ||
        (next === "complained" && ["delivered", "bounced"].includes(prior)));
    if (eligible) {
      await db.query(
        `UPDATE op.messages SET state=$3 WHERE namespace_id=$1 AND id=$2 AND generation=$4`,
        [namespace, mapping.message_id, next, mapping.generation]);
    }
    const disposition = eligible ? "applied" : block ? "blocked" : "stale";
    await db.query(
      `INSERT INTO op.audit(namespace_id,id,actor,reason,correlation) VALUES ($1,$2,$3,$4,$5)`,
      [namespace, randomUUID(), actor, kind + ":" + disposition, message.correlation]);
    await bind(db, "mapper");
    await db.query(
      `UPDATE op.events SET disposition=$4,namespace_id=$5,message_id=$6
       WHERE provider=$1 AND account=$2 AND event_id=$3`, [...ids, disposition, namespace, mapping.message_id]);
    return disposition;
  });
}
