// Worker-only composition. No HTTP handler or default network transport.
// The release host owns the authenticated Broker client and fenced ledger.
import { createHash } from 'node:crypto'
import { providerHeaders } from './senders.ts'
import { render } from '../../showcase/mail/render.mjs'

const digest = s => createHash('sha256').update(s).digest('hex')
const valid = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const mailbox = v => typeof v === 'string' && /^[^@\s,;<>]+@[^@\s,;<>]+$/.test(v)
const requireTrue = value => { if (value !== true) throw Error('Showcase dispatch held') }

export async function dispatchShowcase(lease, host) {
  const {namespace,id,binding,snapshot,expires,keyId,revision} = lease
  const live = () => host.recoveryVerified() === true && Number.isSafeInteger(expires) &&
    expires > Date.now() + 10000 && expires <= Date.now() + 90000
  requireTrue(live() && namespace === 'outpost-showcase' && valid(binding) &&
    typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) &&
    typeof keyId === 'string' && /^v[1-9]\d*-[0-9a-f]{64}$/.test(keyId) && keyId === host.keyId &&
    Number.isSafeInteger(revision) && revision > 0 && mailbox(host.admin) && mailbox(host.sender) &&
    typeof snapshot === 'string' && Buffer.byteLength(snapshot) <= 16384 &&
    lease.snapshotDigest === digest(snapshot))
  // Must be a committed, single-use, dual-OIDC decision for this exact lease.
  const result = await host.openOnce(lease)
  const bytes = result?.payload
  try {
    requireTrue(result?.authorized === true && result.delivery === true &&
    result.binding === binding && result.revision === revision && result.keyId === keyId &&
    result.snapshotDigest === lease.snapshotDigest && result.expires === expires && live())
    requireTrue(Buffer.isBuffer(bytes))
    requireTrue(bytes.length <= 1024)
    const raw = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
    const {format,to,...snapshot} = JSON.parse(raw)
    const {from,replyTo,...intent}=snapshot
    const legacy=format==='showcase-mail-v1' && from===undefined && replyTo===undefined
    requireTrue((legacy || format==='showcase-mail-v2') && to === host.admin &&
      JSON.stringify({format,to,...snapshot}) === raw)
    const delivery=legacy?{from:host.sender}:providerHeaders({from,replyTo})
    const mail = render(intent)
    const manual = intent.kind === 'validation'
    // Atomic permit must check current suppression, grant, policy, token generation,
    // lease fence and expiry and consume any separate manual authorization.
    const key = 'outpost-showcase/' + id
    requireTrue(await host.reserveAttempt(lease, {manual, key}))
    requireTrue(live())
    try {
      const response = await host.send({to:[host.admin],...mail,...delivery},
        {idempotencyKey:key,signal:AbortSignal.timeout(8000)})
      requireTrue(typeof response?.id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(response.id))
      requireTrue(await host.recordAcceptance(lease,response.id))
      return 'accepted'
    } catch {
      // An uncertain outcome must never be retried by this process.
      await host.hold(lease)
      return 'held'
    }
  } finally { if (Buffer.isBuffer(bytes)) bytes.fill(0) }
}
