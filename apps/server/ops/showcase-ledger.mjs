import { readMigrationFiles } from "drizzle-orm/migrator";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { MlKem768SealEncryptor } from "@tgoliveira/outpost/adapters";
import { messageContext } from "../src/seal.mjs";

function docker(args, input) {
  const result = spawnSync("docker", args, { input, timeout: 60000 });
  if (result.status !== 0) throw Error(result.stderr.toString().slice(0, 400));
  return result.stdout;
}

const owner = "neondb_owner";
const db = "outpost_server";
const sql = (id, input, target = db) => docker(["exec", "-i", id, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
  "-U", owner, "-d", target], input).toString().trim();

async function cluster(work, database = db) {
  const id = docker(["run", "--pull=never", "--network=none", "--rm", "-d",
    "--tmpfs", "/var/lib/postgresql/data", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
    "-e", "POSTGRES_USER=" + owner, "-e", "POSTGRES_DB=" + database,
    "postgres:16-alpine", "-c", "listen_addresses="]).toString().trim();
  try {
    const [info] = JSON.parse(docker(["inspect", id]));
    assert.equal(info.HostConfig.NetworkMode, "none");
    assert.deepEqual(Object.keys(info.HostConfig.PortBindings ?? {}), []);
    assert.equal(info.Mounts.every(m => m.Type === "tmpfs"), true);
    // Wait for the final postmaster, skipping the entrypoint's temporary server.
    for (let i = 0; i < 80; i++) {
      if (docker(["exec", id, "cat", "/proc/1/comm"]).toString().trim() === "postgres") {
        try {
          assert.equal(sql(id, "select 1", database), "1");
        } catch (error) {
          if (i === 79) throw error;
          await sleep(250);
          continue;
        }
        return await work(id);
      }
      await sleep(250);
    }
    throw Error("Database unavailable");
  } finally {
    docker(["stop", "-t", "3", id]);
  }
}

const migration = n => readFileSync(new URL("../db/" + n + ".sql", import.meta.url), "utf8");
const pair = generateKeyPairSync("ml-kem-768");
const ns='outpost-showcase';
await cluster(async id=>{
  sql(id, "CREATE DATABASE outpost_showcase; REVOKE CONNECT ON DATABASE outpost_showcase FROM PUBLIC;");
  const migrationsFolder = fileURLToPath(new URL("../node_modules/@tgoliveira/secure-auth/migrations", import.meta.url));
  for (const m of readMigrationFiles({ migrationsFolder })) sql(id, m.sql.join("\n"));
  for (const n of ["001","013","014","runtime"]) sql(id, migration(n));
  for (const n of ["016","017","018","019","020","021","036-compat","036"]) sql(id,"BEGIN;\n"+migration(n)+"\nCOMMIT;");
  const run = q=>sql(id,q);
  run(`CREATE ROLE worker_login LOGIN; CREATE ROLE signer_login LOGIN;
    GRANT op_showcase_worker TO worker_login WITH INHERIT TRUE, SET FALSE;
    GRANT op_showcase_signer TO signer_login WITH INHERIT TRUE, SET FALSE;
    INSERT INTO op.namespaces VALUES ('${ns}','tenant','app','production');
    INSERT INTO op.accounts VALUES ('resend','${ns}','production');
    INSERT INTO op.bindings VALUES ('${ns}','resend','${ns}','production');`);
  const rpc=(role,query)=>run(`SET ROLE ${role}_login; SELECT ${query};`);
  const worker=q=>rpc('worker',q), signer=q=>rpc('signer',q);
  for(const role of [worker,signer]) {
    assert.throws(()=>role('* FROM op.messages'));
    assert.throws(()=>role('* FROM outpost_leases.showcase'));
  }
  assert.throws(()=>worker("outpost_leases.showcase_consume('a','b','c',1)"));
  assert.throws(()=>worker("outpost_leases.showcase_reserve('a','b',false)"));
  assert.throws(()=>worker("outpost_leases.showcase_finish('a','b',NULL)"));
  assert.throws(()=>signer("* FROM outpost_leases.showcase_claim(NULL)"));
  const add=async (msg, manual=false)=>{
    const envelope=await new MlKem768SealEncryptor(pair.publicKey,'fixture').seal('fixture',messageContext(ns,msg));
    run(`INSERT INTO op.messages(namespace_id,id,provider,account,purpose,snapshot,recipient_mac,account_mac,policy_revision,sender,lane,state,expires_at,correlation)
      VALUES ('${ns}','${msg}','resend','${ns}','showcase-identity','${JSON.stringify(envelope)}','r','a','v1','server@mail.tgoliveira11.tech','standard','queued',now()+interval '1 day','fixture');
      INSERT INTO op.commands VALUES ('${ns}','${manual?'showcase_validation_v1':msg}','send','mac','v1',NULL,'${msg}','fixture',now()+interval '1 day');`);
  };
  const claim = (arg='NULL')=>worker(`row_to_json(t) FROM outpost_leases.showcase_claim(${arg}) t`);
  function consume(row) {
    const {id,binding,expires,snapshot}=row;
    const digest=createHash('sha256').update(snapshot).digest('hex');
    const call=(d,e)=>signer(`outpost_leases.showcase_consume('${id}','${binding}','${d}',${e})`);
    assert.equal(call('bad',expires),'f');
    assert.equal(call(digest,expires-1),'f');
    assert.equal(call(digest,expires),'t');
    assert.equal(call(digest,expires),'f');
  }
  const reserve=(r,manual=false)=>signer(`outpost_leases.showcase_reserve('${r.id}','${r.binding}',${manual})`);
  const finish=(r,receipt='NULL')=>signer(`outpost_leases.showcase_finish('${r.id}','${r.binding}',${receipt})`);
  await add('one',true);
  assert.equal(claim(),'');
  const one=JSON.parse(claim("'one'"));
  assert.equal(claim("'one'"),'');
  assert.equal(reserve(one,true),'f');
  consume(one);
  assert.equal(reserve(one),'f');
  assert.equal(reserve(one,true),'t');
  assert.equal(reserve(one,true),'f');
  assert.equal(finish(one,`'${randomUUID()}'`),'t');
  assert.equal(finish(one),'f');
  assert.equal(run('SELECT count(*) FROM op.receipts'),'1');
  run("DELETE FROM op.commands");
  await add('two',true);
  assert.equal(claim("'two'"),'');
  await add('blocked');
  const blocked=JSON.parse(claim());
  consume(blocked);
  run(`INSERT INTO op.suppressions VALUES ('${ns}','showcase-identity','r','test')`);
  assert.equal(reserve(blocked),'f');
  assert.equal(finish(blocked),'t');
  run('DELETE FROM op.suppressions');
  await add('held');
  const held=JSON.parse(claim());
  consume(held);
  assert.equal(reserve(held),'t');
  assert.equal(finish(held),'t');
  assert.equal(run("SELECT state FROM op.messages WHERE id='held'"),'failed');
  await add('stale');
  const stale=JSON.parse(claim());
  consume(stale);
  run("UPDATE op.messages SET fence=fence+1 WHERE id='stale'");
  assert.equal(reserve(stale),'f');
  assert.equal(finish(stale),'f');
  assert.equal(claim(),'');
  console.log('PASS showcase ledger isolation, signature binding, suppression, one-shot reservation, receipt, held uncertainty and fencing');
});
