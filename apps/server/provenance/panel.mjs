// Once only. Keep the credential in process memory through human confirmation.
import {operator,ensure,origin} from './operator.mjs'
await operator('main',async({db,one,keys,email,lines,step})=>{
  step('enrollment')
  await db.query('BEGIN')
  let credential
  try{
    await db.query('LOCK TABLE outpost_control_plane.enrolled_keys IN EXCLUSIVE MODE')
    ensure(!(await one('select 1 from outpost_control_plane.enrolled_keys limit 1')))
    const user=await one(`select u.id from users u join user_two_factor_settings f on u.id=f.user_id
      where u.email=$1 and u.status='active' and u.role='user' and u.email_verified_at is not null and f.enabled`,[email])
    ensure(user)
    const scopes=['metrics:read']
    step('issuance')
    credential=await keys.createKey({name:'Outpost Server revocation check',scopes,expiryDays:50/1440})
    const {id,expiresAt}=credential.apiKey
    const service=await one(`insert into outpost_identity.services values(gen_random_uuid(),
      'outpost-server','tgoliveira11','outpost-server','production',$1,gen_random_uuid(),true,$2)
      returning service_id,revision`,[origin,expiresAt])
    await db.query('insert into outpost_identity.bindings values($1,$2,$3,$4,$5,null)',
      [id,service.service_id,service.revision,scopes,expiresAt])
    await db.query('insert into outpost_control_plane.enrolled_keys(key_id,owner_id) values($1,$2)',[id,user.id])
    step('initial verification')
    ensure((await keys.validateKey(credential.rawKey))?.keyId===id)
    ensure(await one('select service_id from outpost_identity.resolve($1,$2,$3)',[id,origin,scopes]))
    ensure(!await one('select service_id from outpost_identity.resolve($1,$2,$3)',[id,origin,['messages:send']]))
    await db.query('COMMIT')
  }catch(e){await db.query('ROLLBACK');throw e}
  console.log('PASS one enrolled credential, metrics only, message scope denied')
  step('panel verification')
  const timeout=setTimeout(()=>process.exit(1),50*60*1000)
  try{
    while((await lines.next()).value==='verify'){
      const {id}=credential.apiKey
      const audit=await one(`select k.expires_at>clock_timestamp() as unexpired
        from outpost_control_plane.revocation_audit a join public.api_keys k on k.id=a.key_id
        join outpost_identity.bindings b on b.key_id=k.id
        where k.id=$1 and k.revoked_at=a.revoked_at and k.revoked_by=a.owner_id
        and b.revoked_at=a.revoked_at and a.reason='G2 validation'`,[id])
      if(!audit){console.log('Pending panel confirmation');continue}
      ensure(audit.unexpired && await keys.validateKey(credential.rawKey)===null)
      ensure(!await one('select service_id from outpost_identity.resolve($1,$2,$3)',[id,origin,['metrics:read']]))
      console.log('PASS audit correlated, credential and binding denied before expiry')
      break
    }
  }finally{clearTimeout(timeout)}
})
