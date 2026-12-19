import {createHmac, timingSafeEqual} from 'node:crypto'

const suite = 'ml-kem-768-hkdf-sha256-aes-256-gcm'
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const columns = ['expiresAt', 'html', 'kind', 'scheduledAt', 'senderId', 'subject', 'text', 'to']
const context = (namespace, occurrence) => ({
  messageId: JSON.stringify(['relay-v1', namespace, occurrence]), column: 'body'
})
const utc = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === (s.includes('.') ? s : s.slice(0,-1)+'.000Z')

// D05 Mode A. Only flat raw fields cross the host boundary. The Server rechecks all input and policy.
function encode(rendered) {
  if (!rendered || Object.keys(rendered).some(k => !columns.includes(k))) throw Error('invalid')
  const raw = Object.fromEntries(columns.filter(k => Object.hasOwn(rendered,k)).map(k => [k,rendered[k]]))
  if (Object.values(raw).some(v => typeof v !== 'string' || !v.length || !v.isWellFormed()) ||
      raw.kind !== 'raw' || !raw.to || raw.to.length > 254 || !/^[^@\s,;<>]+@[^@\s,;<>]+$/.test(raw.to) ||
      !raw.senderId || !/^[a-z][a-z0-9_-]{0,63}$/.test(raw.senderId) ||
      !raw.subject || raw.subject.length > 200 || /[\r\n]/.test(raw.subject) ||
      !(raw.html || raw.text) || raw.html?.length > 65536 || raw.text?.length > 65536 ||
      !utc(raw.expiresAt) || Date.parse(raw.expiresAt) <= Date.now() ||
      (raw.scheduledAt && (!utc(raw.scheduledAt) || Date.parse(raw.scheduledAt) >= Date.parse(raw.expiresAt))))
    throw Error('invalid')
  const body = JSON.stringify(raw)
  if (Buffer.byteLength(body) > 96 * 1024) throw Error('too_large')
  return {body, expiresAt: raw.expiresAt}
}

// Caller supplies the SAME checked-out client and transaction used for the domain mutation.
// Propagate all failures to that transaction. A retry of a committed event cannot replace its body.
export async function stage(db, {namespace, occurrence, render, sealer, macKey}) {
  if (typeof namespace !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(namespace) ||
      typeof occurrence !== 'string' || !uuid.test(occurrence) || sealer?.alg !== suite ||
      !(macKey instanceof Uint8Array) || macKey.length < 32) throw Error('invalid')
  const {body, expiresAt} = encode(await render())
  const binding = context(namespace,occurrence)
  const fingerprint = createHmac('sha256',macKey).update(binding.messageId).update(body).digest()
  const sealed = await sealer.seal(body,binding)
  if (sealed.alg !== suite) throw Error('unavailable')
  const inserted = await db.query(`INSERT INTO outpost_relay.events
    (namespace,occurrence,fingerprint,expires_at,snapshot) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (namespace,occurrence) DO NOTHING`,[namespace,occurrence,fingerprint,expiresAt,sealed])
  if (inserted.rowCount === 1) return 'staged'
  const {rows:[prior]} = await db.query(`SELECT fingerprint FROM outpost_relay.events
    WHERE namespace=$1 AND occurrence=$2`,[namespace,occurrence])
  if (!prior || !timingSafeEqual(fingerprint,prior.fingerprint)) throw Error('conflict')
  return 'duplicate'
}

// Each relay operation uses one autocommitted statement. No transaction is held over HTTP.
export async function claim(db, namespace) {
  const {rows:[job]} = await db.query(`WITH candidate AS (
    SELECT namespace,occurrence,expires_at<=statement_timestamp() AS expired
    FROM outpost_relay.events WHERE namespace=$1 AND (
      (state IN ('pending','leased') AND due_at<=statement_timestamp()) OR
      (state='hold' AND snapshot IS NOT NULL AND expires_at<=statement_timestamp()))
    ORDER BY due_at,occurrence FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE outpost_relay.events AS e SET
    state=CASE WHEN c.expired THEN 'hold' ELSE 'leased' END,
    lease=CASE WHEN NOT c.expired THEN gen_random_uuid() END,
    snapshot=CASE WHEN NOT c.expired THEN e.snapshot END,
    attempts=e.attempts+1, due_at=clock_timestamp()+interval '15 seconds'
    FROM candidate c WHERE (e.namespace,e.occurrence)=(c.namespace,c.occurrence)
    RETURNING e.namespace,e.occurrence,e.snapshot,e.lease,e.state,e.attempts,e.expires_at`,[namespace])
  return job
}

export async function openClaim(job, opener) {
  if (job.state !== 'leased' || opener?.alg !== suite || job.snapshot.alg !== suite) throw Error('unavailable')
  const body = await opener.open(job.snapshot,context(job.namespace,job.occurrence))
  const raw = JSON.parse(body)
  if (encode(raw).body !== body || Date.parse(raw.expiresAt) !== job.expires_at.getTime()) throw Error('invalid')
  return body
}

async function finish(db, job, state, delay, receipt) {
  const {rowCount} = await db.query(`UPDATE outpost_relay.events SET
    state=$4, lease=NULL, due_at=clock_timestamp()+$5::integer*interval '1 millisecond',
    message_id=$6, correlation_id=$7, snapshot=CASE WHEN $4<>'accepted' AND expires_at>clock_timestamp() THEN snapshot END
    WHERE namespace=$1 AND occurrence=$2 AND state='leased' AND lease=$3 AND due_at>clock_timestamp()`,
    [job.namespace,job.occurrence,job.lease,state,delay,receipt?.messageId,receipt?.correlationId])
  return rowCount === 1 ? state : 'stale'
}

export async function settle(db, job, receipt) {
  if (!uuid.test(receipt?.messageId?.toLowerCase()) || !uuid.test(receipt?.correlationId?.toLowerCase()) ||
      !(receipt.state === 'queued' || receipt.deduplicated === true)) throw Error('unavailable')
  return finish(db,job,'accepted',0,receipt)
}

export async function relayOne({db,namespace,opener,client,signal}) {
  signal?.throwIfAborted()
  const job = await claim(db,namespace)
  if (!job) return 'idle'
  if (job.state === 'hold') return 'hold'
  // Key service failures leave the sealed obligation recoverable after lease expiry.
  const body = await openClaim(job,opener)
  let receipt
  try {
    receipt = await client.sendMessage(body,{idempotencyKey:job.occurrence,signal})
  } catch (error) {
    // Unclassified exceptions, cancellation and transport ambiguity retain the exact bytes.
    const retry = error?.retryable !== false || error?.outcomeUnknown === true || signal?.aborted
    const delay = Math.max(1000 * 2 ** Math.min(6,job.attempts-1),error?.retryAfterMs ?? 0)
    if (!retry || !Number.isFinite(delay) || delay > 2147483647 ||
        Date.now()+delay >= job.expires_at.getTime()) return finish(db,job,'hold',0)
    return finish(db,job,'pending',Math.ceil(delay))
  }
  return settle(db,job,receipt)
}
