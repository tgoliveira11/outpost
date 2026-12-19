// Run with node --conditions=react-server provenance/flags.mjs.
// No requests, DB bindings, credentials, sessions or replacement services.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { release } from './pins.mjs'
import { packageVersion, requireApiKeys, secureAuthAuthority, activationApproved } from '../src/secure-auth.ts'
import { openAdmission } from '../src/connections.ts'
import { centralAdmission } from '../src/admission.ts'

const require = createRequire(import.meta.url)
const entry = '@tgoliveira/secure-auth/next'
const { createSecureAuth, withApiKeyAuth } = require(entry)
assert.equal(packageVersion(), '0.15.0')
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
  assert.equal(services.adminService.isEnabled(), false)
  assert.deepEqual(Object.keys(keys).sort(), ['createKey', 'isEnabled', 'listKeys', 'revokeKey', 'validateKey'])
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

  // Production admission cannot construct a verifier, pool or command handler.
  // No downstream arguments are provided, so a different failure must fail the check.
  assert.throws(() => requireApiKeys(config.apiKeys?.enabled), denied)
  assert.throws(() => secureAuthAuthority(config), denied)
  assert.throws(() => openAdmission(config), denied)
  assert.throws(() => centralAdmission({ enabled: activationApproved, audience: origin }), denied)
  console.log('PASS', process.version, release.version, config.apiKeys ? 'apiKeys=false' : 'apiKeys omitted',
    'published switches off; Server activation, authority, connections and admission refused')
}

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
console.log('No proof of credential acceptance, authorized HTTP behavior or independent live gate isolation.')
