// Offline only. No credential issuer, HTTP listener, or trust in external keys.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { generateKeyPair, jwtVerify, SignJWT } from 'jose'

const now = 1_800_000_000
const workflow = 'b'.repeat(40)
const expected = {
  iss: 'https://identity.example.invalid',
  aud: 'urn:example:template-publisher',
  sub: 'repo:fixture/catalog:environment:release',
  repository: 'fixture/catalog',
  repository_id: '101',
  repository_owner_id: '202',
  ref: 'refs/heads/main',
  ref_protected: 'true',
  sha: 'a'.repeat(40),
  environment: 'release',
  event_name: 'push',
  job_workflow_ref: 'fixture/workflows/.github/workflows/publish.yml@' + workflow,
  job_workflow_sha: workflow,
}
const artifact = 'sha256:' + 'c'.repeat(64) // From the trusted synthetic release record.
const keys = await generateKeyPair('RS256')
function sign(overrides = {}, key = keys.privateKey) {
  return new SignJWT({ ...expected, iat: now - 5, nbf: now - 5, exp: now + 120,
    jti: 'fixture-001', ...overrides }).setProtectedHeader({ alg: 'RS256' }).sign(key)
}

function evaluator(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE used (issuer TEXT, jti TEXT, expires INTEGER, PRIMARY KEY(issuer,jti)) STRICT')
  const reserve = db.prepare('INSERT INTO used VALUES(?,?,?) ON CONFLICT(issuer,jti) DO NOTHING')
  return async token => {
    const { payload: p } = await jwtVerify(token, keys.publicKey, {
      algorithms: ['RS256'], issuer: expected.iss, audience: expected.aud,
      currentDate: new Date(now * 1000), requiredClaims: ['jti', 'exp', 'nbf', 'iat'],
    })
    if (Object.entries(expected).some(([k, v]) => p[k] !== v) ||
        ![p.iat, p.nbf, p.exp].every(Number.isSafeInteger) || p.iat > now ||
        typeof p.jti !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(p.jti)) {
      throw Error('policy denied')
    }
    if (reserve.run(p.iss, p.jti, p.exp).changes !== 1) throw Error('replay')
    return { artifact, expires: Math.min(p.exp, now + 300) }
  }
}

test('different signing key, mismatched or missing release claims consume no reservation', async t => {
  const evaluate = evaluator(t)
  const foreign = await generateKeyPair('RS256')
  await assert.rejects(evaluate(await sign({}, foreign.privateKey)), { code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' })
  for (const field of Object.keys(expected)) {
    for (const value of [undefined, 'different']) {
      const denial = ['iss', 'aud'].includes(field)
        ? { code: 'ERR_JWT_CLAIM_VALIDATION_FAILED', claim: field }
        : /policy denied/
      await assert.rejects(evaluate(await sign({ [field]: value })), denial, field)
    }
  }
  for (const overrides of [{event_name: 'pull_request'}, {ref: 'refs/heads/topic'},
    {repository: 'fork/catalog'}, {aud: [expected.aud, 'other']}, {jti: ''}]) {
    await assert.rejects(evaluate(await sign(overrides)), /policy denied/)
  }
  assert.deepEqual(await evaluate(await sign()), { artifact, expires: now + 120 })
})

test('enforce time boundaries and cap simulated authorization at five minutes', async t => {
  const evaluate = evaluator(t)
  await assert.rejects(evaluate(await sign({exp: now})), { code: 'ERR_JWT_EXPIRED' })
  await assert.rejects(evaluate(await sign({nbf: now + 1})), { code: 'ERR_JWT_CLAIM_VALIDATION_FAILED' })
  await assert.rejects(evaluate(await sign({iat: now + 1})), /policy denied/)
  for (const field of ['exp', 'nbf', 'iat', 'jti']) {
    await assert.rejects(evaluate(await sign({[field]: undefined})), { code: 'ERR_JWT_CLAIM_VALIDATION_FAILED' })
  }
  assert.deepEqual(await evaluate(await sign({exp: now + 600})), { artifact, expires: now + 300 })
})

test('32 concurrent verification attempts sharing one issuer and jti yield one decision', async t => {
  const evaluate = evaluator(t)
  const tokens = await Promise.all([sign(), sign({exp: now + 110})])
  const results = await Promise.allSettled(Array.from({length: 32}, (_, i) => evaluate(tokens[i % 2])))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(results.filter(r => r.reason?.message === 'replay').length, 31)
  await assert.rejects(evaluate(await sign()), /replay/)
  assert.equal((await evaluate(await sign({jti: 'fixture-002'}))).artifact, artifact)
})
