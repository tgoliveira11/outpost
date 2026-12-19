import assert from 'node:assert/strict'
import { sealMessage } from '../src/seal.mjs'
import { randomUUID,generateKeyPairSync,randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { withServer } from './local-postgres.mjs'

await withServer(async (_pool, q) => {
  const owner = randomUUID(), sid = randomUUID(), legacy = 'outpost-showcase'
  await q("CREATE ROLE op_showcase_worker NOLOGIN NOINHERIT")
  await q("INSERT INTO op.namespaces VALUES ('outpost-showcase','t','showcase','production')")
  for (const file of ['037','040','041','042','043','044','045','046','047','048','049','050','051']) {
    await q('BEGIN;\n' + readFileSync('db/' + file + '.sql', 'utf8') + '\nCOMMIT;')
    console.log('PASS migration', file)
  }
  await q(`INSERT INTO public.users(id,email,auth_provider,email_verified_at,password_updated_at)
    VALUES($1,'admin@example.invalid','credentials',now()-interval '2 hours',now()-interval '2 hours')`, [owner])
  await q(`INSERT INTO public.user_two_factor_settings(user_id,enabled,secret_encrypted,enabled_at)
    VALUES($1,true,'{}',now()-interval '1 hour')`, [owner])
  await q(`INSERT INTO public.account_sessions(id,user_id,auth_method,expires_at)
    VALUES($1,$2,'credentials',now()+interval '1 hour')`, [sid,owner])
  const ns='outpost-showcase-v2'
  const digest=()=>randomBytes(32).toString('hex')
  const mac=digest()
  process.env.OUTPOST_KEY_CONTEXT='development'
  const pf='postforge-showcase'
  async function fixture(ns,domain) {
    process.env.OUTPOST_MLKEM_PUBLIC_V1=generateKeyPairSync('ml-kem-768').publicKey.export({format:'der',type:'spki'}).toString('base64')
    const envelope=await sealMessage(ns,randomUUID(),Buffer.from('local synthetic tracking'))
    await q(`INSERT INTO op.namespaces VALUES($1,'t',$1,'production')`,[ns])
    await q("INSERT INTO op.sender_domains VALUES($2,$1,true)",[ns,domain])
    await q(`INSERT INTO project_mail.projects(slug,owner_id,environment,key_id,domains,origins,
      settings,streams,limit_hour,enabled,full_delivery) VALUES($1,$2,'production',$3,
      ARRAY[$4::text],ARRAY['https://example.invalid'],
      $5,ARRAY['account'],30,true,true)`,
      [ns,owner,envelope.keyId,domain,{domains:[domain],defaultFrom:{email:'admin@'+domain}}])
    const credential=(await q(`WITH k AS (INSERT INTO public.api_keys(name,key_hash,key_prefix,scopes,created_by)
     VALUES('Project mail',gen_random_uuid()::text,'sa_test1',ARRAY['messages:send'],$1) RETURNING id)
     INSERT INTO project_mail.keys SELECT id,$2 FROM k RETURNING id`,[owner,ns])).rows[0].id
    await q("INSERT INTO project_mail.recipients VALUES($1,$2,'account',now()+interval '16 minutes')",[ns,mac])
    return {envelope,credential}
  }
  const outpost=await fixture(ns,'example.invalid')
  const postforge=await fixture(pf,'postforge.invalid')
  const c=await _pool.connect()
  const run=(sql,args)=>c.query(sql,args)
  const report=async(session=sid)=>(await run('SELECT project_mail.track_report($1,$2) AS report',[owner,session])).rows[0].report
  const open=h=>run('SELECT project_mail.track_open($1)',[h])
  const prepare=({id,ticket,hash})=>run('SELECT project_mail.track_prepare($1,$2,$3)',[id,ticket,hash])
  async function message(project=ns,stream='account',state='signed',write=q){
    const {envelope,credential}=project===pf?postforge:outpost
    const id=randomUUID(), ticket=digest(), hash=digest()
    await write(`INSERT INTO op.project_messages(namespace_id,id,credential,occurrence,request_mac,recipient_mac,stream,
      envelope,revision,expires_at,state,binding,deadline)
      VALUES($1,$2,$3,$2,$4,$5,$6,$7,1,now()+interval '14 minutes',$8,$9,now()+interval '80 seconds')`,
      [project,id,credential,digest(),mac,stream,envelope,state,ticket])
    return {id,ticket,hash}
  }
  async function reserve(m,patch={},register=prepare){
    await run('BEGIN')
    try {
      await run("SELECT project_mail.fence($1,$2,'reserve',NULL,NULL)",[m.id,m.ticket])
      await run('SAVEPOINT tracking')
      await register({...m,...patch})
      await run('COMMIT')
    } catch(e){ await run('ROLLBACK'); throw e }
  }
  const finish=(m,receipt=randomUUID())=>run("SELECT project_mail.fence($1,$2,'finish',NULL,$3)",[m.id,m.ticket,receipt])
  try{
    await run('SET ROLE outpost_control')
    await assert.rejects(run('SELECT * FROM op.showcase_open_tracking'),/permission denied/)
    await assert.rejects(report(randomUUID()),/Denied/)
    for(const role of ['op_api','op_worker','op_showcase_worker']){
      const priv=await q(`SELECT has_function_privilege($1,'project_mail.track_open(text)','EXECUTE') OR
        has_function_privilege($1,'project_mail.track_prepare(text,text,text)','EXECUTE') OR
        has_function_privilege($1,'project_mail.track_report(uuid,uuid)','EXECUTE') AS allowed`,[role])
      assert.equal(priv.rows[0].allowed,false)
    }
    const m=await message()
    await assert.rejects(prepare(m),/Tracking unavailable/)
    await assert.rejects(reserve(m,{ticket:digest()}),/Tracking unavailable/)
    await assert.rejects(reserve(m,{hash:'A'.repeat(64)}),/check constraint/)
    await reserve(m)
    await assert.rejects(prepare(m),/Tracking unavailable/)
    await open(m.hash)
    assert.deepEqual(await report(),[])
    const receipt=randomUUID()
    await run("SELECT outpost_control_plane.resend_event($1,$2,'delivered',now())",[randomUUID(),receipt])
    await finish(m,receipt)
    const [row]=await report()
    assert.equal(row.id,m.id)
    assert.ok(row.openedAt && row.deliveredAt)
    await open(m.hash)
    assert.deepEqual((await report())[0],row)
    // Upgrade with an existing row and a live control connection.
    await q('BEGIN;\n' + readFileSync('db/052.sql','utf8') + '\nCOMMIT;')
    const pfPrepare=({id,ticket,hash})=>run('SELECT project_mail.track_prepare($1,$2,$3,$4)',[pf,id,ticket,hash])
    const pfOpen=(hash,slug=pf)=>run('SELECT project_mail.track_open($1,$2)',[slug,hash])
    const pfReport=async(slug=pf,session=sid)=>(await run('SELECT project_mail.track_report($1,$2,$3) AS report',[slug,owner,session])).rows[0].report
    await assert.rejects(run('SELECT project_mail.scoped_track_open($1,$2)',[ns,digest()]),/permission denied/)
    await assert.rejects(pfReport(ns),/Denied/)
    await assert.rejects(pfReport(pf,randomUUID()),/Denied/)
    assert.deepEqual(await pfReport(),[])
    const p=await message(pf)
    const other=await message()
    await assert.rejects(reserve(p),/Tracking unavailable/)
    await assert.rejects(reserve(other,{},pfPrepare),/Tracking unavailable/)
    await reserve(other)
    await finish(other)
    await pfOpen(other.hash)
    await pfOpen(other.hash,ns)
    assert.equal((await report()).find(x=>x.id===other.id).openedAt,null)
    await reserve(p,{},pfPrepare)
    await open(p.hash)
    await pfOpen(p.hash,ns)
    const delivered=randomUUID()
    await finish(p,delivered)
    await run("SELECT outpost_control_plane.resend_event($1,$2,'delivered',now())",[randomUUID(),delivered])
    const [before]=await pfReport()
    assert.equal(before.id,p.id)
    assert.equal(before.openedAt,null)
    assert.ok(before.deliveredAt)
    await pfOpen(p.hash)
    const [record]=await pfReport()
    assert.ok(record.openedAt)
    await pfOpen(p.hash)
    assert.deepEqual(await pfReport(),[record])
    assert.deepEqual((await report()).map(x=>x.id),[other.id,m.id])
    assert.deepEqual((await report())[1],row)
    // A tracking-only failure may be rolled back without spending a second reserve.
    const fallback=await message(pf)
    await run('BEGIN')
    await run("SELECT project_mail.fence($1,$2,'reserve',NULL,NULL)",[fallback.id,fallback.ticket])
    await run('SAVEPOINT tracking')
    await assert.rejects(pfPrepare({...fallback,hash:'invalid'}),/check constraint/)
    await run('ROLLBACK TO SAVEPOINT tracking; RELEASE SAVEPOINT tracking; COMMIT')
    await finish(fallback)
    assert.deepEqual(await pfReport(),[record])
    console.log('PASS migration 052, isolated reports, cross-project negatives, replay and savepoint rollback')
    const held=await message()
    await reserve(held)
    await finish(held,null)
    await open(held.hash)
    assert.equal((await q('SELECT opened_at FROM op.showcase_open_tracking WHERE message_id=$1',[held.id])).rows[0].opened_at,null)
    for(const [project,stream] of [[legacy,'account'],[ns,'incident']]){
      await run('BEGIN; RESET ROLE')
      try {
        const other=await message(project,stream,'attempted',run)
        await run('SET ROLE outpost_control')
        await assert.rejects(prepare(other),/Tracking unavailable/)
      } finally {await run('ROLLBACK')}
    }
    for(let i=0;i<11;i++){
      const next=await message()
      await reserve(next)
      await finish(next)
      await open(next.hash)
    }
    const list=await report()
    assert.equal(list.length,10)
    assert.ok(list.every(x=>x.openedAt && !x.deliveredAt && x.id!==m.id))
    await q("UPDATE op.showcase_open_tracking SET created_at=now()-interval '31 days',opened_at=NULL")
    await open(m.hash)
    await pfOpen(p.hash)
    assert.deepEqual(await pfReport(),[])
    assert.deepEqual(await report(),[])
    assert.equal((await q('SELECT count(*)::int AS n FROM op.showcase_open_tracking WHERE opened_at IS NOT NULL')).rows[0].n,0)
    await q('SELECT op.purge_project_mail()')
    assert.equal((await q('SELECT count(*)::int AS n FROM op.showcase_open_tracking')).rows[0].n,0)
    console.log('PASS isolated showcase tracking, atomic reserve, receipt race, replay, report and expiry')
  }finally{await run('RESET ROLE');c.release()}
})
