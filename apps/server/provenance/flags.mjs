// Run with node --conditions=react-server provenance/flags.mjs.
// No requests, DB bindings, credentials, sessions or replacement services.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { release } from './pins.mjs'
import { packageVersion, requireApiKeys, secureAuthAuthority, activationApproved } from '../src/secure-auth.ts'
import { activationDenial, centralAuthEnabled, requirePublishedKeys } from '../src/activation.mjs'
import { openAdmission } from '../src/connections.ts'
import { centralAdmission } from '../src/admission.ts'

const require = createRequire(import.meta.url)
const entry = '@tgoliveira/secure-auth/next'
const { createSecureAuth, withApiKeyAuth } = require(entry)
assert.equal(packageVersion(), '0.16.1')
assert.equal(release.version, packageVersion())
const origin = 'https://outpost-server.vercel.app'
const disabled = { app: { baseUrl: origin }, auth: {}, webauthn: {}, admin: { enabled: false } }
const denied = { message: 'unavailable' }
assert.equal(activationApproved(), false)

for (const config of [disabled, { ...disabled, apiKeys: { enabled: false } }]) {
  const auth = createSecureAuth(config)
  const services = await auth.getServices()
  const keys = services.apiKeyService
  assert.equal(keys.isEnabled(), false)
  assert.throws(() => keys.personal(undefined, { audience: "local", scope: "read" }), /Personal API keys disabled/)
  assert.equal(services.adminService.isEnabled(), false)
  assert.deepEqual(Object.keys(keys).sort(), ['createKey', 'isEnabled', 'listKeys', 'personal', 'revokeKey', 'validateKey'])
  assert.deepEqual(Object.keys(auth.routes.adminApiKeys).sort(), ['DELETE', 'GET', 'POST'])
  for (const handler of Object.values(auth.routes.adminApiKeys)) assert.equal(typeof handler, 'function')
  assert.equal(typeof withApiKeyAuth, 'function')

  // No key was supplied. A null result alone does not demonstrate flag enforcement.
  assert.equal(await keys.validateKey(), null)
  // A read with no DB configured reaches the package's own repository. This is
  // characterization of the pinned release, never a substitute for authorization.
  assert.equal(services.config.db, undefined)
  await assert.rejects(keys.listKeys(), error =>
    error instanceof TypeError && error.message.includes('select') && error.stack.includes('listAll'))
  for (const method of ['createKey', 'validateKey', 'revokeKey', 'listKeys']) {
    assert.doesNotMatch(Function.prototype.toString.call(keys[method]), /\bisEnabled\s*\(|\benabled\b/)
  }

  assert.throws(() => requirePublishedKeys(keys), failure('service'))
}

// Distinguish refusals at the exact production guard. A generic exception,
// absent database or permanent release closure cannot pass a module check.
function failure(reason) {
  return error => error.message === denied.message && activationDenial(error) === reason
}
const original = process.env.OUTPOST_CENTRAL_AUTH
const enabled = { ...disabled, apiKeys: { enabled: true } }
const active = (await createSecureAuth(enabled).getServices()).apiKeyService
assert.equal(active.isEnabled(), true)
requirePublishedKeys(active)
try {
  for (const optIn of [undefined, 'disabled', 'enabled']) {
    if (optIn === undefined) delete process.env.OUTPOST_CENTRAL_AUTH
    else process.env.OUTPOST_CENTRAL_AUTH = optIn
    for (const config of [disabled, { ...disabled, apiKeys: { enabled: false } }, enabled]) {
      const flag = config.apiKeys?.enabled
      const expected = optIn !== 'enabled' ? 'host' : flag !== true ? 'module' : 'release'
      assert.throws(() => requireApiKeys(flag), failure(expected))
      assert.throws(() => secureAuthAuthority(config), failure(expected))
      assert.throws(() => openAdmission(config), failure(expected))
      assert.throws(() => centralAdmission({
        enabled: centralAuthEnabled, audience: origin, authority: [config],
      }), expected === 'host' ? denied : failure(expected))
    }
  }
} finally {
  if (original === undefined) delete process.env.OUTPOST_CENTRAL_AUTH
  else process.env.OUTPOST_CENTRAL_AUTH = original
}
assert.equal(activationApproved(), false)
console.log('PASS all nine host, module and release guard combinations denied')
console.log('PASS published disabled service refused and enabled service recognized')

// Guard against silently carrying these findings forward across package changes.
// Inspect the exact CJS artifact used by the Server without invoking mutations.
const artifact = readFileSync(require.resolve(entry), 'utf8')
for (const [method, target] of [
  ['adminApiKeysGet', 'listKeys'], ['adminApiKeysPost', 'createKey'],
  ['adminApiKeysDelete', 'revokeKey'], ['withApiKeyAuth', 'validateKey']
]) {
  const start = artifact.indexOf('function ' + method + '(')
  const end = artifact.indexOf('\n}', start)
  assert.ok(start >= 0 && end > start)
  const body = artifact.slice(start, end)
  assert.ok(body.includes('apiKeyService.' + target + '('))
  assert.doesNotMatch(body, /apiKeyService\.isEnabled|apiKeys\??\.enabled/)
}
console.log('LIMIT: disabled upstream listKeys reached the unbound DB. Admin routes remain registered.')
console.log('Static only: no direct key switch in published methods, admin handlers or middleware.')
console.log('Process-local Server guards only. No credential acceptance, HTTP authorization or deployment changes.')
