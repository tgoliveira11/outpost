// T43. Disconnected policy model. No token verifier, tool registration or dispatch.
import assert from 'node:assert/strict'
import test from 'node:test'

const ports = new Map([
  ['in-app', 'sealed-inbox-v1'],
  ['webhook', 'verified-endpoint-v1'],
  ['sms', 'opt-out-v1'],
  ['push', 'registered-device-v1'],
])

// All inputs except request represent trusted, freshly loaded synthetic facts.
// A positive result means eligible for further review only.
function evaluate({request, principal, adapter, consent, policy}) {
  if (!request || Object.keys(request).sort().join(',') !== 'channel,version') return false
  const {channel, version} = request
  const capability = ports.get(channel)
  if (!capability || version !== 1 || adapter?.channel !== channel ||
      adapter.version !== version || adapter.capability !== capability ||
      adapter.ready !== true) return false
  if (policy?.enabled !== true || policy.approved !== true || policy.suppressed !== false ||
      principal?.verified !== true || principal.active !== true ||
      principal.kind !== 'secure-auth-m2m' || principal.scope !== 'messages:send' ||
      principal.grant !== capability || consent?.active !== true ||
      consent.channel !== channel || !Number.isSafeInteger(policy.now) ||
      !Number.isSafeInteger(consent.expires) || consent.expires <= policy.now) return false
  const bound = (record, fields) => fields.every(field =>
    typeof policy[field] === 'string' && policy[field].trim() && record[field] === policy[field])
  const namespace = ['tenant', 'project', 'environment']
  return bound(principal, [...namespace, 'client']) &&
    bound(adapter, [...namespace, 'destination']) &&
    bound(consent, [...namespace, 'recipient', 'purpose', 'destination'])
}

for (const [channel, capability] of ports) {
  const namespace = {tenant:'alpha', project:'one', environment:'test'}
  const target = {...namespace, destination:'opaque-1'}
  const subject = {...target, recipient:'subject-1', purpose:'alerts'}
  const facts = {
    request:{channel, version:1},
    principal:{...namespace, client:'agent-1', kind:'secure-auth-m2m', verified:true,
      active:true, scope:'messages:send', grant:capability},
    adapter:{...target, channel, version:1, capability, ready:true},
    consent:{...subject, channel, active:true, expires:101},
    policy:{...subject, client:'agent-1', enabled:true, approved:true, suppressed:false, now:100},
  }
  test(channel + ' permits review only for the exact negotiated tuple', () => {
    assert.equal(evaluate(facts), true)
    for (const [name, record] of Object.entries(facts)) {
      for (const field of Object.keys(record)) {
        const copy = structuredClone(facts)
        delete copy[name][field]
        assert.equal(evaluate(copy), false, name + '.' + field)
      }
    }
  })
  test(channel + ' refuses foreign grants, adapters and consent', () => {
    for (const [other, grant] of [...ports, ['email','messages:send']]) {
      if (other === channel) continue
      assert.equal(evaluate({...facts, consent:{...facts.consent, channel:other}}), false)
      assert.equal(evaluate({...facts, principal:{...facts.principal, grant}}), false)
      assert.equal(evaluate({...facts, adapter:{...facts.adapter, channel:other, capability:grant}}), false)
    }
  })
  test(channel + ' denies escalation, revocation and stale decisions', () => {
    const cases = {
      request:{version:2, channel:'unknown', tenant:'beta', recipient:'override',
        endpoint:'override', consent:true, approved:true, body:'override', tool:'bulk'},
      principal:{kind:'stdio', verified:false, active:false, scope:'messages:read',
        tenant:'beta', project:'two', client:'agent-2', environment:'production'},
      adapter:{ready:false, version:2, destination:'opaque-2', capability:'*', project:'two'},
      consent:{active:false, expires:100, recipient:'subject-2', purpose:'marketing',
        destination:'opaque-2', project:'two', tenant:'beta', environment:'production'},
      policy:{enabled:false, suppressed:true, approved:false, now:102},
    }
    for (const [name, mutations] of Object.entries(cases)) {
      for (const [field, value] of Object.entries(mutations)) {
        const copy = structuredClone(facts)
        copy[name][field] = value
        assert.equal(evaluate(copy), false, name + '.' + field)
      }
    }
  })
}
