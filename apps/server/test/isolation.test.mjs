import { fork } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
import { cluster } from "./cluster.mjs";
import { accept } from "../src/commands.ts";
import { ingest, reconcile } from "../src/callbacks.ts";
import { transaction } from "../src/transaction.ts";

// Exercise the mandatory sealer even in the legacy isolated G1 suite.
process.env.OUTPOST_KEY_CONTEXT="development";
process.env.OUTPOST_MLKEM_PUBLIC_V1 = generateKeyPairSync("ml-kem-768").publicKey
  .export({type:"spki",format:"der"}).toString("base64");
const ring = new Map([["1", randomBytes(32)], ["2", randomBytes(32)]]);
const keys = { current: "1", get: v => ring.get(v) };
const grant = (namespace = "n1") => ({
  namespace, actor: "service", permits: () => true, scopes: ["messages:send"], provider: "fake",
  account: namespace === "n4" ? "sandbox" : "shared", policyRevision: "v1", sender: "primary",
  purpose: "transactional", lane: "standard",
});
const send = (key, recipient = "r1") => ({
  operation: "send", key, correlation: randomUUID(),
  canonicalRequest: Buffer.from(JSON.stringify({ subject: "Synthetic", to: recipient })),
  prepared: { recipientMac: recipient, accountMac: "account-" + recipient,
    expiresAt: new Date(Date.now() + 60000) },
});

function signedEndpoint(account) {
  const secret = randomBytes(32);
  const sign = body => createHmac("sha256", secret).update(body).digest("hex");
  return {
    endpoint: { account, provider: { name: "fake", async verifyWebhook({ rawBody, headers }) {
      const mac = Buffer.from(headers.signature, "hex");
      if (mac.length !== 32 || !timingSafeEqual(mac, Buffer.from(sign(rawBody), "hex"))) {
        throw new Error("invalid signature");
      }
      const event = JSON.parse(rawBody);
      return { ...event, verifiedAt: new Date(event.verifiedAt) };
    } } },
    raw(eventId, receipt, type, extra = {}) {
      const rawBody = JSON.stringify({ provider: "fake", providerEventId: eventId,
        providerMessageId: receipt, type, verifiedAt: Date.now(), ...extra });
      return { rawBody, headers: { signature: sign(rawBody) } };
    },
  };
}

test("G1 • fresh local PostgreSQL, migrated twice", async t => {
  const { root, owner, api, serial, callbacks, jobs, admin, cleanup } = await cluster(t);
  const query = async (text, args) => (await owner.query(text, args)).rows;
  const scoped = (pool, role, identity, text, args) =>
    transaction(pool, role, identity, async db => (await db.query(text, args)).rows);
  const fixtureIds = new Map();
  await t.test("T08 • tenant, app and environment partition identical keys", async () => {
    for (const ns of ["n1", "n2", "n3", "n4"]) {
      const r = await accept(api, keys, grant(ns), send("same-key"));
      fixtureIds.set(ns, r.messageId);
    }
    assert.equal(new Set(fixtureIds.values()).size, 4);
    await assert.rejects(owner.query("INSERT INTO op.bindings VALUES ('n4','fake','shared','test')"), { code: "23503" });
    const tables = await query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE relnamespace='op'::regnamespace AND relkind='r'");
    assert.equal(tables.length, 17);
    assert.ok(tables.every(r => r.relrowsecurity && r.relforcerowsecurity));
    const unsafe = await query(`SELECT rolname FROM pg_roles WHERE rolname IN
      ('op_api','op_worker','op_admin','op_retention','op_callback','op_mapper','op_scheduler')
      AND (rolsuper OR rolbypassrls OR rolcanlogin OR oid IN
        (SELECT relowner FROM pg_class WHERE relnamespace='op'::regnamespace))`);
    assert.deepEqual(unsafe, []);
  });

  await t.test("T09 • pooled reuse, cancellation, worker overlap, read and write isolation", async () => {
    const list = "SELECT id,namespace_id FROM op.messages";
    const check = async (p, role, ns) => {
      const rows = await scoped(p, role, grant(ns), list);
      assert.deepEqual(rows, [{ id: fixtureIds.get(ns), namespace_id: ns }]);
    };
    await check(serial, "api", "n1");
    await assert.rejects(transaction(serial, "api", grant(), async db => {
      await db.query("SET LOCAL statement_timeout='10ms'");
      await db.query("SELECT pg_sleep(1)");
    }), { code: "57014" });
    await check(serial, "api", "n2");
    const session = await serial.connect();
    try {
      await session.query("BEGIN");
      await session.query("SET LOCAL ROLE op_api");
      assert.deepEqual((await session.query(list)).rows, []);
    } finally {
      await session.query("ROLLBACK");
      session.release();
    }
    await Promise.all(["n1","n2"].map(n => check(jobs, "worker", n)));
    const due = await scoped(jobs, "scheduler", undefined, "SELECT * FROM op.due()");
    assert.equal(due.length, 4);
    assert.deepEqual(Object.keys(due[0]).sort(), ["id","namespace_id"]);
    await assert.rejects(scoped(jobs, "scheduler", undefined, list), { code: "42501" });
    await assert.rejects(scoped(api, "api", grant(), "SELECT * FROM op.due()"), { code: "42501" });
    await check(admin, "admin", "n3");
    await check(cleanup, "retention", "n4");
    await assert.rejects(scoped(admin, "admin", grant(), "SELECT snapshot FROM op.messages"), { code: "42501" });
    await assert.rejects(scoped(api, "api", grant(), "SELECT * FROM op.events"), { code: "42501" });
    await assert.rejects(scoped(api, "api", grant(),
      "INSERT INTO op.audit(namespace_id,id,actor,reason,correlation) VALUES ('n2','a','b','c','d')"), { code: "42501" });
    const result = await scoped(jobs, "worker", grant(), "UPDATE op.messages SET state='sent' WHERE id=$1 RETURNING id", [fixtureIds.get("n2")]);
    assert.deepEqual(result, []);
    await query(`INSERT INTO op.actions VALUES ('n1','a','service','d','o','pending',now());
      INSERT INTO op.inbox VALUES ('n1','i','reader','a','{}',now());
      INSERT INTO op.templates VALUES ('n1','t','1','en','d')`);
    for (const [table, valid, invalid] of [
      ["inbox", { ...grant(), recipient: "reader" }, grant()],
      ["actions", grant(), { ...grant(), actor: "other" }],
      ["templates", grant(), grant("n2")],
    ]) {
      const sql = "SELECT id FROM op." + table;
      assert.equal((await scoped(serial, "api", valid, sql)).length, 1);
      assert.deepEqual(await scoped(serial, "api", invalid, sql), []);
    }
  });

  await t.test("T10 • fifty concurrent retries, one debit, immutable receipt, rotation and conflict", async () => {
    const command = send("event-0001");
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => accept(i % 2 ? api : serial, keys, grant(), command)));
    const [first] = results.filter(r => r.state === "queued");
    assert.ok(first);
    assert.equal(results.filter(r => r.deduplicated).length, 49);
    assert.equal(new Set(results.map(r => r.messageId)).size, 1);
    const duplicate = await accept(api, { ...keys, current: "2" }, grant(), send(command.key));
    assert.deepEqual(duplicate, { messageId: first.messageId, correlationId: command.correlation, deduplicated: true });
    await assert.rejects(accept(api, keys, grant(), send(command.key, "changed")), /conflict/);
    await assert.rejects(accept(api, keys, { ...grant(), permits: () => false }, command), /not_found/);
    await assert.rejects(accept(api, keys, { ...grant(), sender: "different" }, command), /not_found/);
    await assert.rejects(accept(api, keys, { ...grant(), scopes: [] }, command), /forbidden/);
    assert.equal((await query("SELECT tokens FROM op.quota WHERE namespace_id='n1'"))[0].tokens, "98");
    assert.equal((await query("SELECT id FROM op.audit WHERE correlation=$1", [command.correlation])).length, 1);
    assert.equal((await query("SELECT id FROM op.messages WHERE correlation=$1", [command.correlation])).length, 1);
  });

  await t.test("T10 • audit failure, expiry and empty quota leave no reservation", async () => {
    const c = send("rollback1");
    await query("ALTER TABLE op.audit ADD CONSTRAINT fail_fixture CHECK(actor <> 'denied')");
    await assert.rejects(accept(api, keys, { ...grant(), actor: "denied" }, c), { code: "23514" });
    await assert.rejects(accept(api, keys, grant(), { ...c, prepared: { ...c.prepared, expiresAt: new Date(0) } }), /unprocessable/);
    assert.deepEqual(await query("SELECT id FROM op.messages WHERE correlation=$1", [c.correlation]), []);
    assert.equal((await query("SELECT tokens FROM op.quota WHERE namespace_id='n1'"))[0].tokens, "98");
    await query("UPDATE op.quota SET tokens=0 WHERE namespace_id='n3'");
    await assert.rejects(accept(api, keys, grant("n3"), c), /limited/);
    assert.deepEqual(await query("SELECT message_id FROM op.commands WHERE idempotency_key=$1", [c.key]), []);
    assert.equal((await accept(api, keys, grant(), c)).state, "queued");
  });

  await t.test("T10 • replay scoped to a cleared generation, conflicting target rejected", async () => {
    const replay = { operation: "replay", target: fixtureIds.get("n1"), correlation: randomUUID(),
      clearedGeneration: 1, key: "replay-01" };
    const operator = { ...grant(), scopes: ["messages:replay"] };
    await query("UPDATE op.messages SET state='failed' WHERE id=$1", [replay.target]);
    await assert.rejects(accept(api, keys, grant(), replay), /forbidden/);
    await assert.rejects(accept(api, keys, operator, { ...replay, target: fixtureIds.get("n2") }), /not_found/);
    assert.equal((await accept(api, keys, operator, replay)).state, "queued");
    assert.equal((await accept(api, keys, operator, replay)).deduplicated, true);
    await assert.rejects(accept(api, keys, operator, { ...replay, target: randomUUID() }), /conflict/);
    await assert.rejects(accept(api, keys, operator, { ...replay, key: "replay-02" }), /not_found/);
  });

  await t.test("T11 • authenticated callbacks, pending reconciliation, account and purpose boundaries", async () => {
    const f = signedEndpoint("shared");
    const other = signedEndpoint("other");
    const raw = f.raw("e1", "p1", "delivered", { tenant: "untrusted" });
    await assert.rejects(ingest(callbacks, other.endpoint, raw), /invalid signature/);
    await assert.rejects(ingest(callbacks, f.endpoint, f.raw("e0","p1","delivered",{verifiedAt: 0})), /invalid callback/);
    await assert.rejects(ingest(callbacks, f.endpoint, f.raw("bad","p1","queued")), /invalid callback/);
    await assert.rejects(ingest(callbacks, f.endpoint, { rawBody: "a".repeat(262145) }), /too_large/);
    assert.equal(await ingest(callbacks, f.endpoint, raw), "pending");
    const id = fixtureIds.get("n2");
    await transaction(jobs, "worker", grant("n2"), async db => {
      await db.query("UPDATE op.messages SET state='sent' WHERE id=$1", [id]);
      await db.query("INSERT INTO op.receipts VALUES ('n2','fake','shared','p1',$1,1)", [id]);
    });
    assert.equal(await ingest(callbacks, other.endpoint, other.raw("e1","p1","delivered")), "pending");
    await transaction(callbacks, "mapper", undefined, async db => {
      const locked = await db.query("SELECT * FROM op.resolve_receipt('fake','shared','p1')");
      assert.equal(locked.rows[0].message_id, id);
      await assert.rejects(query("SELECT * FROM op.receipts WHERE receipt_id='p1' FOR UPDATE NOWAIT"), { code: "55P03" });
    });
    const key = { provider: "fake", account: "shared", eventId: "e1" };
    const outcomes = await Promise.all([reconcile(callbacks,key),ingest(callbacks,f.endpoint,raw)]);
    assert.deepEqual(outcomes.sort(), ["applied","duplicate"]);
    assert.equal(await ingest(callbacks, f.endpoint, f.raw("e1","other","delivered")), "conflict");
    assert.deepEqual(await query("SELECT disposition,conflicted FROM op.events WHERE event_id='e1' AND account='shared'"),
      [{disposition:"applied",conflicted:true}]);
    assert.equal(await ingest(callbacks, f.endpoint, f.raw("e2","p1","failed")), "stale");
    assert.equal((await query("SELECT state FROM op.messages WHERE id=$1", [id]))[0].state, "delivered");
    await query("INSERT INTO op.suppressions VALUES ('n1','newsletter','r1','optout')");
    await assert.rejects(accept(api,keys,{...grant(),purpose:"newsletter"},send("optout-01")), /forbidden/);
    await accept(api,keys,grant(),send("optout-01"));
    await accept(api,keys,{...grant("n2"),purpose:"newsletter"},send("optout-02"));
    const complaint = f.raw("e3","p1","complained");
    const effects = await Promise.all(Array.from({length:10}, () => ingest(callbacks, f.endpoint, complaint)));
    assert.equal(effects.filter(x => x === "applied").length, 1);
    assert.equal((await query("SELECT * FROM op.audit WHERE reason='complained:applied'")).length, 1);
    await assert.rejects(accept(api,keys,grant(),send("blocked-01")), /forbidden/);
    await accept(api,keys,grant("n4"),send("isolated-01"));
  });
  await t.test("T10 • client process exit on either side of commit preserves one obligation", async () => {
    const balance = async () => (await query("SELECT tokens FROM op.quota WHERE namespace_id='n4'"))[0].tokens;
    for (const committed of [false, true]) {
      const before = await balance();
      const command = send("lost-ack-" + committed, "lost");
      const child = fork(new URL("./crash-client.mjs", import.meta.url), [], {
        serialization: "advanced", env: { OUTPOST_KEY_CONTEXT: "development", OUTPOST_MLKEM_PUBLIC_V1: process.env.OUTPOST_MLKEM_PUBLIC_V1 }, timeout: 10000,
      });
      const exit = once(child, "exit");
      child.send({ root, key: ring.get("1"), command, grant: { ...grant("n4"), permits: undefined }, committed });
      assert.deepEqual(await exit, [73, null]);
      const count = async table => (await query(
        "SELECT * FROM op." + table + " WHERE correlation=$1", [command.correlation])).length;
      assert.equal(await count("commands"), Number(committed));
      const retry = await accept(api, keys, grant("n4"), command);
      assert.equal(!!retry.deduplicated, committed);
      assert.equal(await count("commands"), 1);
      assert.equal(await count("audit"), 1);
      assert.equal(await count("messages"), 1);
      assert.equal(Number(await balance()), Number(before) - 1);
    }
  });
});
