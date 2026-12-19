import { readMigrationFiles } from "drizzle-orm/migrator";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { MlKem768OpenEncryptor, MlKem768SealEncryptor } from "@tgoliveira/outpost/adapters";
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
const keyId = "restore-fixture";
const context = messageContext("fixture", "one");
const body = Buffer.from(randomUUID()).toString("base64");
const envelope = await new MlKem768SealEncryptor(pair.publicKey, keyId).seal(body, context);
const read = "SELECT row_to_json(m) FROM op.messages m ORDER BY id";
function verify(id) {
  assert.equal(sql(id, `SELECT
    has_column_privilege('op_worker','op.signals','claim_id','UPDATE')
    AND NOT has_table_privilege('op_api','op.signals','INSERT')
    AND NOT has_schema_privilege('outpost_control','outpost_identity','USAGE')
    AND has_database_privilege('outpost_server_app','outpost_server','CONNECT')
    AND NOT has_database_privilege('op_api','outpost_server','CONNECT')
    AND pg_has_role('outpost_server_app','op_api','SET')
    AND to_regclass('outpost_mcp.clients') IS NOT NULL
    AND (SELECT relforcerowsecurity FROM pg_class WHERE oid='op.messages'::regclass)
    AND (SELECT count(*)=1 FROM op.signals)`), "t");
  return sql(id, "SELECT row_to_json(s) FROM op.signals s");
}

const { archive, original, roles, signal } = await cluster(id => {
  sql(id, "CREATE DATABASE outpost_showcase; REVOKE CONNECT ON DATABASE outpost_showcase FROM PUBLIC;");
  const migrationsFolder = fileURLToPath(new URL("../node_modules/@tgoliveira/secure-auth/migrations", import.meta.url));
  for (const m of readMigrationFiles({ migrationsFolder })) sql(id, m.sql.join("\n"));
  for (const n of ["001","013","014","runtime"]) sql(id, migration(n));
  for (const n of ["016","017","018","019","020","021","022","023","024","025","026","027","028","030","034","035"]) {
    sql(id, "BEGIN;\n" + migration(n) + "\nCOMMIT;");
  }
  sql(id, `
    INSERT INTO op.namespaces VALUES ('fixture','tenant','app','test');
    INSERT INTO op.accounts VALUES ('fake','account','test');
    INSERT INTO op.bindings VALUES ('fixture','fake','account','test');
    SET op.namespace_id='fixture';
    INSERT INTO op.routes VALUES('fixture','fake','account','test','receipt','v1','standard',true);
    INSERT INTO op.rate_buckets VALUES('admission','["fixture"]',100,100,0,100,now());
    INSERT INTO op.messages(destination_domain_mac,namespace_id,id,provider,account,purpose,snapshot,recipient_mac,
      account_mac,policy_revision,sender,lane,state,expires_at,correlation)
    VALUES (repeat('a',64),'fixture','one','fake','account','receipt','${JSON.stringify(envelope).replaceAll("'", "''")}',
      'r','a','v1','test','standard','queued',now()+interval '1 day','fixture');`);
  return {
    roles: docker(["exec", id, "pg_dumpall", "-r", "--no-role-passwords", "-U", owner])
      .toString().replace("CREATE ROLE neondb_owner;", ""),
    signal: verify(id),
    original: sql(id, read),
    archive: docker(["exec", id, "pg_dump", "-Fc", "-U", owner, "-d", db]),
  };
});

await cluster(async id => {
  // Restore database ACLs as well as schema grants via --create.
  sql(id, roles, "postgres");
  docker(["exec", "-i", id, "pg_restore", "--exit-on-error", "--create", "-U", owner, "-d", "postgres"], archive);
  assert.ok(verify(id) === signal, "Signal mismatch");
  const restored = sql(id, read);
  assert.ok(restored === original, "Message row mismatch");
  const row = JSON.parse(restored);
  const open = privateKey => new MlKem768OpenEncryptor([{ keyId, privateKey }])
    .open(row.snapshot, messageContext(row.namespace_id, row.id));
  await assert.rejects(open(generateKeyPairSync("ml-kem-768").privateKey));
  assert.ok(await open(pair.privateKey) === body, "Recovery failed");
}, "postgres");
console.log("T40 local PASS | 035 grants checked | 1 queued row and signal restored | independent key recovered payload | unrelated key refused | 2 isolated clusters, no external database access");
