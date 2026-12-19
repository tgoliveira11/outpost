import { fork } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
import { cluster } from "../test/cluster.mjs";
import { accept } from "../src/commands.ts";
import { ingest, reconcile } from "../src/callbacks.ts";
import { transaction } from "../src/transaction.ts";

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

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import pg from "pg";
import { MlKem768SealEncryptor, MlKem768OpenEncryptor } from "@tgoliveira/outpost/adapters";
import { stage, claim, openClaim, relayOne } from "../../relay/relay.mjs";

test("G8 synthetic host", {timeout: 30000}, async t => {
  const {owner, root, api, callbacks, jobs} = await cluster(t);
  await owner.query("CREATE DATABASE synthetic_host");
  const db = new pg.Client({host: root, user: "bootstrap", database: "synthetic_host", port: 5432, ssl: false});
  await db.connect();
  t.after(() => db.end());
  await db.query(readFileSync(new URL("../../relay/001.sql", import.meta.url), "utf8"));
  const namespace = "n1";
  const occurrence = randomUUID();
  const pair = generateKeyPairSync("ml-kem-768");
  const sealer = new MlKem768SealEncryptor(pair.publicKey,"fixture");
  const opener = new MlKem768OpenEncryptor([{keyId:"fixture",privateKey:pair.privateKey}]);
  const expiresAt = new Date(Date.now()+60000);
  await stage(db, {namespace, occurrence, sealer, macKey: randomBytes(32), render: () => ({
    kind:"raw", to:"fixture@example.invalid", subject:"Synthetic", senderId:"primary",
    text:"Synthetic", expiresAt:expiresAt.toISOString(),
  })});
  const receipts = [];
  await t.test("T35 • lost HTTP response and expired host lease", async t => {
    const committed = Promise.withResolvers();
    const server = createServer(async (req,res) => {
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const receipt = await accept(api, keys, grant(), {
          operation:"send", key:req.headers["idempotency-key"], correlation:randomUUID(),
          canonicalRequest:Buffer.concat(chunks),
          prepared:{recipientMac:"r1",accountMac:"account-r1",expiresAt},
        });
        receipts.push(receipt);
        if (receipts.length === 1) return committed.resolve();
        res.end(JSON.stringify(receipt));
      } catch (error) { committed.reject(error); res.writeHead(500).end(); }
    });
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    t.after(() => { server.close(); server.closeAllConnections(); });
    const {port} = server.address();
    const job = await claim(db, namespace);
    const body = await openClaim(job,opener);
    const child = fork(new URL("./lost-response.mjs",import.meta.url));
    t.after(() => child.kill());
    const exited = once(child,"exit");
    child.send({port,body,key:job.occurrence});
    await Promise.race([committed.promise, exited.then(() => assert.fail("early exit"))]);
    child.kill("SIGKILL");
    assert.deepEqual(await exited,[null,"SIGKILL"]);
    assert.equal(await claim(db,namespace),undefined);
    await db.query("UPDATE outpost_relay.events SET due_at=now()");
    const client = {async sendMessage(body,{idempotencyKey}) {
      const response = await fetch(`http://127.0.0.1:${port}/messages`, {
        method:"POST",body,headers:{"Idempotency-Key":idempotencyKey},
      });
      return response.json();
    }};
    assert.equal(await relayOne({db,namespace,opener,client}),"accepted");
    assert.equal(await relayOne({db,namespace,opener,client}),"idle");
    assert.deepEqual(receipts[1],{messageId:receipts[0].messageId,
      correlationId:receipts[0].correlationId,deduplicated:true});
    assert.deepEqual((await db.query("SELECT attempts,message_id,snapshot FROM outpost_relay.events")).rows,
      [{attempts:2,message_id:receipts[0].messageId,snapshot:null}]);
    for (const table of ["commands","messages"])
      assert.equal((await owner.query("SELECT * FROM op."+table)).rowCount,1);
    assert.equal(Number((await owner.query("SELECT tokens FROM op.quota WHERE namespace_id='n1'")).rows[0].tokens),99);
  });

  await t.test("T37 • lost wake, binding revoked in flight and delayed callback", async () => {
    const id = receipts[0].messageId;
    const binding = {active:true};
    const submissions = [];
    const pending = Promise.withResolvers();
    const started = Promise.withResolvers();
    async function submit() {
      if (!binding.active) throw Error("binding revoked");
      submissions.push(id);
      started.resolve();
      return pending.promise;
    }
    async function poll() {
      const result = await transaction(jobs,"worker",grant(), db => db.query(
        "UPDATE op.messages SET state='sending' WHERE id=$1 AND state='queued' RETURNING id",[id]));
      if (!result.rowCount) return "idle";
      const receipt = await submit();
      await transaction(jobs,"worker",grant(), async db => {
        await db.query("UPDATE op.messages SET state='sent' WHERE id=$1 AND state='sending'",[id]);
        await db.query("INSERT INTO op.receipts VALUES ('n1','fake','shared',$1,$2,1)",[receipt,id]);
      });
      return "sent";
    }
    // No wake is emitted. Periodic polling discovers the committed obligation.
    const dispatch = poll();
    await Promise.race([started.promise,dispatch.then(() => assert.fail("expected dispatch"))]);
    binding.active = false;
    await assert.rejects(submit(), /binding revoked/);
    assert.equal(await poll(),"idle");
    const f = signedEndpoint("shared");
    const event = f.raw("late","receipt","delivered");
    assert.equal(await ingest(callbacks,f.endpoint,event),"pending");
    pending.resolve("receipt");
    assert.equal(await dispatch,"sent");
    assert.equal(await reconcile(callbacks,{provider:"fake",account:"shared",eventId:"late"}),"applied");
    assert.equal(await ingest(callbacks,f.endpoint,event),"duplicate");
    assert.equal(await poll(),"idle");
    assert.deepEqual(submissions,[id]);
    assert.deepEqual((await owner.query("SELECT state FROM op.messages")).rows,[{state:"delivered"}]);
  });
});
