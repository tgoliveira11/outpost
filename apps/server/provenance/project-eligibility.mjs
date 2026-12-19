// Trusted source operator only. Call with a dedicated pg client inside a transaction.
// A full revision replaces exactly one project's single stream, including withdrawals.
import {createHmac} from 'node:crypto'
import assert from 'node:assert/strict'

export async function replaceEligibility(db,{project,stream,revision,entries},secret) {
  assert.match(project,/^[a-z][a-z0-9-]{2,47}$/)
  assert.ok(project!=='outpost-showcase' && ['account','waitlist','incident','emergency'].includes(stream))
  assert.ok(Number.isSafeInteger(revision) && revision>0 && Buffer.isBuffer(secret) && secret.length===32)
  assert.ok(Array.isArray(entries) && entries.length<=10000)
  const rows=entries.map(({email,until})=>{
    assert.ok(typeof email==='string' && /^[^@\s]+@[^@\s]+$/.test(email) && email.length<=254)
    assert.ok(Number.isSafeInteger(until) && until>Date.now() && until<=Date.now()+86400000)
    return {mac:createHmac('sha256',secret).update(JSON.stringify([project,'recipient',email.toLowerCase()])).digest('hex'),
      expiry:new Date(until).toISOString()}
  })
  // Serialize before taking the replacement statement's READ COMMITTED snapshot.
  await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))",['eligibility:'+project+':'+stream])
  // One atomic statement. Reject an older source snapshot even after complete withdrawal.
  const result=await db.query(`
    WITH accepted AS (
      INSERT INTO project_mail.source_versions(project,stream,revision)
      SELECT slug,$2,$3 FROM project_mail.projects WHERE slug=$1 AND $2=ANY(streams)
      ON CONFLICT(project,stream) DO UPDATE SET revision=excluded.revision
      WHERE project_mail.source_versions.revision<excluded.revision RETURNING project,stream
    ), input AS (SELECT * FROM jsonb_to_recordset($4) AS x(mac text,expiry timestamptz)),
    removed AS (
      DELETE FROM project_mail.recipients r USING accepted a
      WHERE r.project=a.project AND r.stream=a.stream AND NOT EXISTS(SELECT FROM input WHERE mac=r.recipient_mac)
    ), added AS (
      INSERT INTO project_mail.recipients SELECT project,mac,stream,expiry FROM accepted CROSS JOIN input
      ON CONFLICT(project,recipient_mac,stream) DO UPDATE SET valid_until=excluded.valid_until
    ) SELECT 1 FROM accepted`,[project,stream,revision,JSON.stringify(rows)])
  assert.equal(result.rowCount,1,'Stale or unauthorized snapshot')
}
