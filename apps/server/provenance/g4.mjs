// Only approved disposable copies. No host, role or scope comes from HTTP.
import pg from 'pg'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'
import {activationApproved} from '../src/activation.mjs'
import {operationalAlerts,recoveryCheck} from '../src/operations.ts'

const pins=['9afa7af679d306cb44c6988d8eee1ac104cf8bd08bd6dec449357b4987813e1e','eac192ec714caa3b0d57dc77534d252d131014d862e2d777ca84eb346633f51b']
const lines=createInterface({input:process.stdin,terminal:false})
let db,phase='input'
console.log('READY')
try{
  const {url,mode,before,incidentMs}=JSON.parse((await lines[Symbol.asyncIterator]().next()).value)
  const u=new URL(url)
  assert(!activationApproved()&&!process.env.VERCEL&&u.protocol==='postgresql:'&&u.hostname.endsWith('.neon.tech')&&
    u.username==='neondb_owner'&&u.pathname==='/outpost_server'&&u.search==='?sslmode=verify-full')
  db=new pg.Client({connectionString:url,connectionTimeoutMillis:10000,statement_timeout:15000})
  await db.connect()
  const one=async(q,a)=>(await db.query(q,a)).rows[0]
  phase='target'
  const {ref}=await one("select current_setting('neon.project_id')||'/'||current_setting('neon.branch_id') ref")
  const index=pins.indexOf(createHash('sha256').update(ref).digest('hex'))
  assert(index>=0&&((mode==='restore'&&index===1)||(['prepare','observe'].includes(mode)&&index===0)))
  await db.query('BEGIN')
  const scopes=await db.query('select distinct namespace_id,tenant_id,application_id,environment from outpost_identity.services')
  assert.equal(scopes.rowCount,1)
  const {namespace_id:ns,tenant_id,application_id,environment}=scopes.rows[0]
  assert.equal(environment,'development')
  assert(!(await one('select 1 from outpost_identity.services where enabled')))
  const scope=[ns,tenant_id,application_id,environment]
  if(mode==='prepare'){
    for(const file of ['022','023','024','025','026','027']){
      phase='migration '+file
      await db.query(readFileSync(new URL('../db/'+file+'.sql',import.meta.url),'utf8'))
    }
    phase='existing service scope'
    await db.query('SET LOCAL ROLE op_owner')
    await db.query("select set_config('op.namespace_id',$1,true)",[ns])
    await db.query('insert into op.namespaces values($1,$2,$3,$4)',scope)
    await db.query('RESET ROLE')
  }
  phase='dashboard'
  const {summary}=await one('select op.dashboard_summary($1,$2,$3,$4) summary',scope)
  assert.equal(summary.routes.length,0)
  assert.deepEqual((await one('select outpost_control_plane.dashboard(NULL,NULL) d')).d,[])
  assert(!(await one("select has_schema_privilege('outpost_control','op','USAGE') allowed")).allowed)
  phase='scope and quota denial'
  await db.query('SET LOCAL ROLE op_owner')
  await db.query("select set_config('op.namespace_id',$1,true)",[ns])
  await db.query('SAVEPOINT unavailable')
  await assert.rejects(db.query("select op.take_token('admission',jsonb_build_array($1::text),false)",[ns]),{code:'PZ503'})
  await db.query('ROLLBACK TO unavailable')
  assert.equal((await db.query('select * from op.next_turn(ARRAY[$1::text])',[ns])).rowCount,0)
  phase='telemetry'
  const {snapshot}=await one('select op.operations_snapshot() snapshot')
  assert.equal(snapshot.total,0)
  const alerts=operationalAlerts(snapshot)
  const report={snapshot,alerts}
  if(mode==='restore'){
    report.recovery=recoveryCheck(before,snapshot,{incidentMs,restorePointMs:before.observedMs,readyMs:snapshot.observedMs})
    assert.deepEqual(report.recovery.discrepancies,[])
  }
  assert.equal((await db.query(mode==='prepare'?'COMMIT':'ROLLBACK')).command,mode==='prepare'?'COMMIT':'ROLLBACK')
  console.log('PASS '+JSON.stringify(report))
}catch(e){
  console.log('Failed',phase,/^[A-Z0-9]{5}$/.test(e.code)?e.code:'check',e.position??'')
  process.exitCode=1
}finally{
  lines.close()
  process.stdin.pause()
  await db?.end()
}
