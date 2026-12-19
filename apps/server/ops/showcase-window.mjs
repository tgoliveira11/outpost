import { readMigrationFiles } from "drizzle-orm/migrator";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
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
  for (const n of ["016","017","018","019","020","021","036-compat","036","037","038"]) sql(id,"BEGIN;\n"+migration(n)+"\nCOMMIT;");
  const run = q=>sql(id,q);
  const envelope=await new MlKem768SealEncryptor(pair.publicKey,'fixture').seal('fixture',messageContext(ns,'fixture'));
  run(`INSERT INTO op.namespaces VALUES ('${ns}','tenant','app','production'),('other','tenant','other','production');
    INSERT INTO op.accounts VALUES ('resend','${ns}','production');
    INSERT INTO op.bindings VALUES ('${ns}','resend','${ns}','production'),('other','resend','${ns}','production');
    INSERT INTO op.quota(namespace_id,bucket,tokens) VALUES ('${ns}','send',1),('other','send',1);`);
  const command=(key=randomUUID(),scope=ns,purpose='showcase-identity')=>`
    SET LOCAL ROLE op_api;
    SET LOCAL op.namespace_id='${scope}';
    INSERT INTO op.commands VALUES ('${scope}','${key}','send','mac','v1',NULL,'${key}','fixture',now()+interval '1 day');
    INSERT INTO op.messages(namespace_id,id,provider,account,purpose,snapshot,recipient_mac,account_mac,policy_revision,sender,lane,state,expires_at,correlation)
      VALUES ('${scope}','${key}','resend','${ns}','${purpose}','${JSON.stringify(envelope)}','r','a','v1','server@mail.tgoliveira11.tech','standard','queued',now()+interval '1 day','fixture');
    UPDATE op.quota SET tokens=tokens-1 WHERE namespace_id='${scope}' AND bucket='send' AND tokens>0 RETURNING tokens;`
  const count=()=>run('SELECT cardinality(admitted) FROM outpost_leases.showcase_window')
  assert.throws(()=>run("SET ROLE op_api; SELECT * FROM outpost_leases.showcase_window"))
  assert.equal(run('BEGIN;'+command(undefined,'other')+'COMMIT;'),'0')
  assert.equal(run('BEGIN;'+command(undefined,ns,'unrelated')+'ROLLBACK;'),'0')
  assert.equal(run('BEGIN;'+command()+'ROLLBACK;'),'1')
  assert.equal(count(),'0')
  assert.equal(run('BEGIN;'+Array.from({length:30},()=>command()).join('')+'COMMIT;'),Array(30).fill('1').join('\n'))
  assert.equal(count(),'30')
  assert.throws(()=>run('BEGIN;'+command()+'COMMIT;'),/Showcase limited/)
  assert.equal(run("SELECT count(*) FROM op.messages WHERE namespace_id='outpost-showcase'"),'30')
  assert.equal(run('BEGIN;'+command('showcase_validation_v1')+'COMMIT;'),'0')
  assert.equal(count(),'30')
  run("UPDATE outpost_leases.showcase_window SET admitted[1]=clock_timestamp()-interval '1 hour'")
  assert.equal(run('BEGIN;'+command()+'COMMIT;'),'0')
  assert.throws(()=>run('BEGIN;'+command()+'COMMIT;'),/Showcase limited/)
  assert.equal(count(),'30')
  console.log('PASS scoped rolling 30, rollback, atomic debit, manual separation and expiration')
})
