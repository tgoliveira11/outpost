import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { authSchema } from '@tgoliveira/secure-auth'
import { packageVersion, activationApproved, requireApiKeys } from '../src/secure-auth.ts'
import { centralAdmission } from '../src/admission.ts'
import { release } from './pins.mjs'

const read = name => JSON.parse(readFileSync(new URL('../'+name, import.meta.url),'utf8'))
const lock = read('package-lock.json').packages['node_modules/'+release.name]
assert.equal(read('package.json').dependencies[release.name], release.version)
assert.equal(packageVersion(), lock.version)
assert.equal(lock.integrity, 'sha512-'+Buffer.from(release.sha512,'hex').toString('base64'))
const portalLock = read('portal/package-lock.json').packages
assert.equal(read('portal/package.json').dependencies[release.name], release.version)
assert.equal(portalLock[''].dependencies[release.name], release.version)
assert.equal(portalLock['node_modules/'+release.name].version, release.version)
assert.equal(portalLock['node_modules/'+release.name].integrity, lock.integrity)
assert.equal(read('portal/node_modules/'+release.name+'/package.json').version, release.version)
const next = createRequire(import.meta.url)('@tgoliveira/secure-auth/next')
assert.equal(typeof next.getLoginTwoFactorInitialUsernameEmail, 'function')
assert.equal(typeof next.withApiKeyAuth,'function')
assert.equal(typeof centralAdmission,'function')
assert.equal(activationApproved(), false)
assert.throws(() => requireApiKeys(), /unavailable/)
const { openAdmission } = await import('../src/connections.ts')
assert.equal(typeof openAdmission, 'function')
for (const table of ['passkeyCredentials','accountSessions','userTwoFactorBackupCodes','userTwoFactorSettings','auditEvents']) {
  assert.ok(authSchema[table])
}
for (const field of ['id','scopes','expiresAt','revokedAt','createdAt','lastUsedAt']) {
  assert.ok(authSchema.apiKeys[field])
}
const journal = read('node_modules/'+release.name+'/migrations/meta/_journal.json')
assert.equal(journal.entries.length,6)
for (const {tag} of journal.entries) {
  assert.ok(readFileSync(new URL('../node_modules/'+release.name+'/migrations/'+tag+'.sql',import.meta.url)).length)
}
console.log('PASS',process.version,release.name,packageVersion(),'published server exports, lock integrity, schema, six migrations, activation closed')
