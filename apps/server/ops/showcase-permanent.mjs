import { readMigrationFiles } from "drizzle-orm/migrator";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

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
const ns='outpost-showcase';
await cluster(async id=>{
  sql(id, "CREATE DATABASE outpost_showcase; REVOKE CONNECT ON DATABASE outpost_showcase FROM PUBLIC;");
  const migrationsFolder = fileURLToPath(new URL("../node_modules/@tgoliveira/secure-auth/migrations", import.meta.url));
  for (const m of readMigrationFiles({ migrationsFolder })) sql(id, m.sql.join("\n"));
  for (const n of ["001","013","014","runtime"]) sql(id, migration(n));
  for (const n of ["016","017","018","019","020","021","036-compat","036","037"]) sql(id,"BEGIN;\n"+migration(n)+"\nCOMMIT;");
  const run = q=>sql(id,q);
  const actor=randomUUID(), sid=randomUUID(), svc=randomUUID(), rev=randomUUID()
  const admin='outpost_control_plane'
  run(`INSERT INTO public.users(id,email,auth_provider,email_verified_at,password_updated_at)
    VALUES('${actor}','admin@example.invalid','credentials',now()-interval '2 hours',now()-interval '2 hours');
    INSERT INTO public.user_two_factor_settings(user_id,enabled,secret_encrypted,enabled_at)
    VALUES('${actor}',true,'{}',now()-interval '1 hour');
    INSERT INTO public.account_sessions(id,user_id,auth_method,expires_at)
    VALUES('${sid}','${actor}','credentials',now()+interval '1 hour');
    INSERT INTO outpost_identity.services VALUES ('${svc}','${ns}','tgoliveira11','${ns}','production','outpost-showcase-mail','${rev}',true,now()+interval '2 days');
    INSERT INTO ${admin}.showcase_authority VALUES ('${actor}','${svc}','${rev}');
    INSERT INTO op.namespaces VALUES('${ns}','tgoliveira11','${ns}','production');
    INSERT INTO op.policies VALUES('${ns}','${rev}','${JSON.stringify({
      enabled:true,serviceAccountId:svc,scopes:['messages:send'],domainVerified:true,provider:'resend',account:ns,
      sender:'server@mail.tgoliveira11.tech',purpose:'showcase-identity',recipientMac:'a'.repeat(64),
      expiresAt:Date.now()+172800000,templateDigest:null,messageIds:[],operator:false
    })}');`)
  const ctl=(stmt,rotate='',service=svc)=>run(`SET ROLE outpost_control; SET search_path=pg_catalog,${admin},pg_temp;
    SET outpost.owner_id='${actor}'; SET outpost.session_id='${sid}'; SET outpost.rotate_id='${rotate}';
    SET outpost.showcase_service_id='${service}'; ${stmt}`)
  const list=`SELECT count(*) FROM showcase_keys('${actor}','${sid}')`
  const issue=(suffix,scope='messages:send')=>`INSERT INTO api_keys(name,key_hash,key_prefix,created_by,scopes,expires_at)
    VALUES('Showcase identity mail','$2b$10$' || repeat('${suffix}',53),'sa_abcde','${actor}',ARRAY['${scope}'],clock_timestamp()+interval '30 days')
    RETURNING id,key_hash,key_prefix`
  const revoke=key=>ctl(`SELECT showcase_revoke('${actor}','${sid}','${key}')`)
  assert.equal(ctl(list),'0')
  assert.throws(()=>ctl(list,'',randomUUID()))
  assert.throws(()=>ctl('select * from public.api_keys'))
  assert.throws(()=>ctl(issue('b','admin:manage')))
  const [key,hash,prefix]=ctl(issue('a')).split('|')
  assert.deepEqual([hash,prefix],['',''])
  assert.equal(ctl(list),'1')
  assert.throws(()=>ctl(issue('b')))
  assert.throws(()=>ctl(issue('b'),randomUUID()))
  const next=ctl(issue('b'),key).split('|')[0]
  assert.equal(ctl(list),'2')
  const valid=k=>run(`SELECT count(*) FROM outpost_identity.resolve('${k}','outpost-showcase-mail',ARRAY['messages:send'])`)
  assert.equal(valid(key),'1')
  assert.equal(valid(next),'1')
  assert.equal(run(`SELECT expires_at<now()+interval '61 minutes' FROM public.api_keys WHERE id='${key}'`),'t')
  assert.equal(run(`SELECT (p.grants->>'expiresAt')::bigint > extract(epoch FROM now()+interval '29 days')*1000
    FROM op.policies p JOIN outpost_identity.services s ON p.revision=s.revision::text`),'t')
  assert.throws(()=>ctl(issue('c'),next))
  assert.equal(revoke(randomUUID()),'f')
  assert.equal(revoke(key),'t')
  assert.equal(valid(key),'0')
  assert.equal(valid(next),'1')
  assert.equal(revoke(key),'f')
  assert.equal(run('SELECT count(*) FROM outpost_control_plane.showcase_key_audit'),'3')
  run("BEGIN;"+migration('039')+"COMMIT;")
  const resolve=(k,a='outpost-showcase-mail',scope='messages:send')=>run(`SET ROLE op_identity;
    SELECT permanent,until_at IS NULL FROM outpost_identity.resolve_showcase('${k}','${a}',ARRAY['${scope}'])`)
  const permanent=suffix=>issue(suffix).replace("clock_timestamp()+interval '30 days'","NULL")
  const opt="SET outpost.never_expires='true';"
  assert.equal(resolve(next),'f|f')
  assert.throws(()=>ctl(permanent('c'),next))
  assert.throws(()=>ctl(opt+issue('c'),next))
  const first=ctl(opt+permanent('c'),next).split('|')[0]
  assert.equal(resolve(first),'t|t')
  assert.equal(resolve(first,'outpost-mcp'),'')
  assert.equal(resolve(first,'outpost-showcase-mail','metrics:read'),'')
  assert.equal(valid(first),'0')
  assert.equal(ctl(`SELECT expires_at IS NULL FROM showcase_keys('${actor}','${sid}') WHERE id='${first}'`),'t')
  assert.equal(resolve(next),'f|f')
  assert.equal(revoke(next),'t')
  const second=ctl(opt+permanent('d'),first).split('|')[0]
  assert.equal(resolve(first),'t|f')
  assert.equal(resolve(second),'t|t')
  assert.equal(revoke(first),'t')
  assert.equal(resolve(first),'')
  const timed=ctl(issue('e'),second).split('|')[0]
  assert.equal(resolve(timed),'f|f')
  assert.equal(resolve(second),'t|f')
  assert.equal(revoke(second),'t')
  assert.equal(revoke(timed),'t')
  const third=ctl(opt+permanent('f')).split('|')[0]
  assert.equal(resolve(third),'t|t')
  run("UPDATE outpost_identity.services SET enabled=false")
  assert.equal(resolve(third),'')
  run("UPDATE outpost_identity.services SET enabled=true")
  assert.equal(resolve(third),'')
  console.log('PASS explicit permanence, redaction, isolation, rotation, bounded retirement, revoke, revision denial')
})
