import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
const { Pool } = createRequire(import.meta.url)("pg");

export async function cluster(t) {
  const root = mkdtempSync(join(tmpdir(), "op-g1-"));
  const data = join(root, "data");
  const bin = process.env.PGBIN;
  if (!bin || !/^\/[\w./-]+$/.test(root)) throw new Error("Set PGBIN and use a short local TMPDIR");
  const command = (name, ...args) => execFileSync(join(bin, name), args,
    { env: { PATH: process.env.PATH, LC_ALL: "C" }, stdio: ["ignore", "pipe", "inherit"] });
  command("initdb", "-D", data, "-U", "bootstrap", "-A", "trust", "-E", "UTF8", "--no-locale");
  // No TCP. Never read a database URL. Only this process's private temporary directory.
  command("pg_ctl", "-D", data, "-l", join(root, "log"), "-o",
    "-c listen_addresses='' -c unix_socket_directories=" + root, "-w", "start");
  const pools = [];
  t.after(async () => {
    await Promise.all(pools.map(p => p.end()));
    command("pg_ctl", "-D", data, "-m", "fast", "-w", "stop");
    rmSync(root, { recursive: true });
  });
  function pool(user, max = 1) {
    const p = new Pool({ user, max, database: "postgres", host: root, port: 5432,
      ssl: false, connectionTimeoutMillis: 10000 });
    pools.push(p);
    return p;
  }
  const owner = pool("bootstrap");
  const migration = readFileSync(new URL("../db/001.sql", import.meta.url), "utf8");
  await owner.query(migration);
  await owner.query(migration);
  await owner.query(`
    -- The current command writer includes the nullable routing column from 026.
    ALTER TABLE op.messages ADD COLUMN destination_domain_mac text CHECK (destination_domain_mac ~ '^[a-f0-9]{64}$');
    CREATE ROLE ingress LOGIN NOINHERIT;
    GRANT op_api TO ingress;
    CREATE ROLE callbacks LOGIN NOINHERIT;
    GRANT op_mapper, op_callback TO callbacks;
    CREATE ROLE jobs LOGIN NOINHERIT;
    GRANT op_worker, op_scheduler TO jobs;
    CREATE ROLE control LOGIN NOINHERIT;
    GRANT op_admin TO control;
    CREATE ROLE cleanup LOGIN NOINHERIT;
    GRANT op_retention TO cleanup;
    INSERT INTO op.namespaces VALUES
      ('n1','org','app','prod'), ('n2','other','app','prod'),
      ('n3','org','second','prod'), ('n4','org','app','test');
    INSERT INTO op.accounts VALUES ('fake','shared','prod'),('fake','other','prod'),('fake','sandbox','test');
    INSERT INTO op.bindings SELECT namespace_id,'fake',
      CASE WHEN environment='prod' THEN 'shared' ELSE 'sandbox' END, environment FROM op.namespaces;
    INSERT INTO op.quota(namespace_id,bucket,tokens) SELECT namespace_id,'send',100 FROM op.namespaces;
  `);
  return { root, owner, api: pool("ingress", 12), serial: pool("ingress"), callbacks: pool("callbacks", 5),
    jobs: pool("jobs", 2), admin: pool("control"), cleanup: pool("cleanup") };
}
