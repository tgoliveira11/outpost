import { resolveSender, type SenderPolicy } from "./senders.ts";
import { resolveTemplate } from "./registry.ts";
import { renderIsolated } from "./renderer.ts";
import { routingFailure } from "./routing.ts";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { sealMessage } from "./seal.mjs";
import { transaction, type Connection, type Identity, type Pool } from "./transaction.ts";

// Internal port, downstream of validation, authorization and seal-only rendering.
// Only the trusted host supplies route, binding and MACs. No raw request goes into SQL.
export type Grant = Identity & {
  scopes: readonly string[];
  // Current resource grant, resolved by the trusted authority for this operation.
  permits: (messageId: string) => boolean;
  provider: string;
  account: string;
  sender: string;
  purpose: string;
  policyRevision: string;
  lane: "standard" | "auth";
};
type Prepared = {
  domainMac?: string;
  recipientMac: string;
  accountMac: string;
  expiresAt: Date;
  dueAt?: Date;
  registered?: boolean;
  projectSender?: boolean;
  templateDigest?: string;
  approvedTemplateLinks?: readonly string[];
};
export type Command = {
  key: string;
  correlation: string;
} & (
  | { operation: "send"; canonicalRequest: Uint8Array; prepared: Prepared }
  | { operation: "replay"; target: string; clearedGeneration: number }
);
export type Keys = { current: string; get(version: string): Uint8Array | undefined };
export type Receipt = { messageId: string; correlationId: string } &
  ({ state: "queued" } | { deduplicated: true });

export function fingerprint(keys: Keys, version: string, ns: string, command: Command) {
  const key = keys.get(version);
  if (!key || key.length < 32) throw new Error("unavailable");
  const mac = createHmac("sha256", key);
  mac.update(JSON.stringify([ns, command.operation, command.operation === "replay" ? command.target : null]));
  if (command.operation === "send") {
    if (!command.canonicalRequest.byteLength) throw new Error("invalid");
    mac.update(command.canonicalRequest);
  }
  return mac.digest();
}

async function checkDestination(db: Connection, grant: Grant, recipient: string, accountMac: string) {
  const result = await db.query(
    `SELECT op.blocked($1,$2,$3) OR EXISTS (
       SELECT FROM op.suppressions WHERE namespace_id=$4 AND purpose=$5 AND recipient_mac=$6
     ) AS denied`, [grant.provider, grant.account, accountMac, grant.namespace, grant.purpose, recipient],
  );
  if (result.rows[0]?.denied !== false) throw new Error("forbidden");
}

// Only a newly reserved command needs the registry. The request MAC covers the
// exact inputs, but the encrypted snapshot contains no variable map or source.
export async function snapshot(db: Connection, namespace: string, id: string, p: Prepared, request: Uint8Array, revision?:string):Promise<Awaited<ReturnType<typeof sealMessage>>> {
  if(p.projectSender) {
    const {rows:[row]}=await db.query("SELECT op.sender_policy($1) AS settings",[revision]);
    const input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(request));
    const resolved=resolveSender(row?.settings as SenderPolicy,input);
    const data=Buffer.from(JSON.stringify({...input,...resolved}));
    try {return await snapshot(db,namespace,id,{...p,projectSender:false},data);}
    finally {data.fill(0)}
  }
  if (!p.registered) {
    if (p.templateDigest !== undefined) throw new Error("forbidden");
    return sealMessage(namespace, id, request);
  }
  if (!p.templateDigest) throw new Error("forbidden");
  const {kind, to, senderId, from, replyTo, expiresAt, scheduledAt, template} = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(request));
  if (kind !== "template" || !template) throw new Error("invalid");
  const pin = {id:template.id, version:template.version, locale:template.locale, digest:p.templateDigest};
  const manifest = await resolveTemplate(db, pin).catch((error: unknown) => {
    if (error instanceof Error && error.message === "not_found") throw error;
    throw new Error("unavailable");
  });
  const {subject,html,text} = await renderIsolated(manifest, template.vars, p.approvedTemplateLinks);
  const bytes = Buffer.from(JSON.stringify({kind:"raw", to, senderId, from, replyTo, expiresAt, scheduledAt,
    subject, html, text, resolvedTemplate:pin}));
  try { return await sealMessage(namespace, id, bytes); }
  finally { bytes.fill(0); }
}

async function createMessage(db: Connection, grant: Grant, id: string, correlation: string, p: Prepared, canonicalRequest: Uint8Array, sealed?: object) {
  if (!p.recipientMac || !p.accountMac) {
    throw new Error("invalid");
  }
  await checkDestination(db, grant, p.recipientMac, p.accountMac);
  const inserted = await db.query(
    `INSERT INTO op.messages
       (namespace_id,id,provider,account,purpose,snapshot,recipient_mac,account_mac,
        policy_revision,sender,lane,state,due_at,expires_at,correlation,template_digest,destination_domain_mac)
     SELECT $1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,'queued',
            coalesce($12::timestamptz,now()),$13::timestamptz,$14,$15,$16
     WHERE $13::timestamptz > greatest(clock_timestamp(),$12::timestamptz)`,
    [grant.namespace, id, grant.provider, grant.account, grant.purpose,
      JSON.stringify(sealed ?? await snapshot(db, grant.namespace, id, p, canonicalRequest, grant.policyRevision)),
      p.recipientMac, p.accountMac, grant.policyRevision, grant.sender, grant.lane,
      p.dueAt ?? null, p.expiresAt, correlation, p.templateDigest ?? null, p.domainMac ?? null],
  );
  if (!inserted.rowCount) throw new Error("unprocessable");
}

async function requeue(db: Connection, grant: Grant, target: string, generation: number) {
  if (!grant.permits(target)) throw new Error("not_found");
  const args = [grant.namespace, target, generation, grant.provider, grant.account, grant.sender, grant.purpose];
  const { rows: [row] } = await db.query(
    `SELECT recipient_mac,account_mac FROM op.messages
      WHERE namespace_id=$1 AND id=$2 AND generation=$3 AND provider=$4 AND account=$5
        AND sender=$6 AND purpose=$7 AND state='failed' AND expires_at>clock_timestamp()
        AND snapshot ? 'ciphertext' FOR UPDATE`, args);
  if (!row) throw new Error("not_found");
  await checkDestination(db, grant, String(row.recipient_mac), String(row.account_mac));
  const changed = await db.query(
    `UPDATE op.messages SET state='queued', generation=generation+1
      WHERE namespace_id=$1 AND id=$2 AND generation=$3 AND state='failed'
        AND expires_at>clock_timestamp()`, args.slice(0, 3));
  if (!changed.rowCount) throw new Error("conflict");
}

export async function accept(pool: Pool, keys: Keys, grant: Grant, command: Command): Promise<Receipt> {
  return transaction(pool, "api", grant, db => acceptBound(db, keys, grant, command, async id => {
    if (!grant.permits(id)) throw new Error("not_found");
  }));
}

// Trusted composition only. The caller already bound the API role and namespace.
export async function acceptBound(db: Connection, keys: Keys, grant: Grant, command: Command,
  authorizeReceipt: (id: string) => Promise<void>): Promise<Receipt> {
  if (!grant.scopes.includes("messages:" + command.operation)) throw new Error("forbidden");
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(command.key)) throw new Error("invalid");
  // Keep the sealed bytes and the idempotency MAC on the same immutable input.
  if (command.operation === "send") command = { ...command, canonicalRequest: Buffer.from(command.canonicalRequest), prepared: {...command.prepared} };
  try { return await reserve(db, keys, grant, command, authorizeReceipt); }
  finally { if (command.operation === "send") command.canonicalRequest.fill(0); }
}

// Only a trusted review transaction can supply a presealed, ID-bound snapshot.
type Reviewed = { id: string; version: string; digest: Buffer; envelope: object };
export async function commitReviewed(db: Connection, keys: Keys, grant: Grant, command: Command, review: Reviewed) {
  return reserve(db, keys, grant, command, async () => {throw Error("conflict")}, review);
}

async function reserve(db: Connection, keys: Keys, grant: Grant, command: Command,
  authorizeReceipt: (id: string) => Promise<void>, reviewed?: Reviewed): Promise<Receipt> {
  const ns = grant.namespace;
  const target = command.operation === "replay" ? command.target : null;
  const id = target ?? reviewed?.id ?? randomUUID();
  const version = reviewed?.version ?? keys.current;
  const digest = reviewed?.digest ?? fingerprint(keys, version, ns, command);
  // The unique constraint waits for concurrent writers. The next statement gets
  // a fresh READ COMMITTED snapshot, including the winner after its commit.
  const reserved = await db.query(
    `INSERT INTO op.commands
      (namespace_id,idempotency_key,operation,request_mac,key_version,target_id,message_id,correlation,expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '30 days')
     ON CONFLICT (namespace_id,idempotency_key) DO NOTHING`,
    [ns, command.key, command.operation, digest.toString("hex"), version, target, id, command.correlation],
  );
  if (!reserved.rowCount) {
    const { rows: [row] } = await db.query(
      `SELECT c.key_version,c.request_mac,c.message_id,c.correlation,c.expires_at>clock_timestamp() AS active,
              m.provider,m.account,m.sender,m.purpose
       FROM op.commands c JOIN op.messages m ON m.namespace_id=c.namespace_id AND m.id=c.message_id
       WHERE c.namespace_id=$1 AND c.idempotency_key=$2`, [ns, command.key]);
    if (!row || row.provider !== grant.provider || row.account !== grant.account ||
        row.sender !== grant.sender || row.purpose !== grant.purpose) throw new Error("not_found");
    await authorizeReceipt(String(row.message_id));
    if (!row.active) throw new Error("conflict");
    const previous = Buffer.from(String(row.request_mac), "hex");
    const expected = fingerprint(keys, String(row.key_version), ns, command);
    if (previous.length !== expected.length || !timingSafeEqual(previous, expected)) throw new Error("conflict");
    return { messageId: String(row.message_id), correlationId: String(row.correlation), deduplicated: true };
  }
  try {
    if (command.operation === "send") await createMessage(db, grant, id, command.correlation, command.prepared, command.canonicalRequest, reviewed?.envelope);
    else await requeue(db, grant, id, command.clearedGeneration);
  } catch (error) {
    const failure = routingFailure(error);
    if (failure) throw new Error(failure);
    throw error;
  }
  const debit = await db.query(
    `UPDATE op.quota SET tokens=tokens-1, updated_at=clock_timestamp()
      WHERE namespace_id=$1 AND bucket='send' AND tokens>0`, [ns]);
  if (!debit.rowCount) throw new Error("limited");
  await db.query(
    `INSERT INTO op.audit(namespace_id,id,actor,reason,correlation) VALUES ($1,$2,$3,$4,$5)`,
    [ns, randomUUID(), grant.actor, command.operation, command.correlation]);
  return { messageId: id, correlationId: command.correlation, state: "queued" };
}
