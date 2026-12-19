import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { release as pin } from './pins.mjs'

const source = 'https://github.com/' + pin.repository
const registry = 'https://registry.npmjs.org/'
const integrity = 'sha512-' + Buffer.from(pin.sha512, 'hex').toString('base64')

export function checkPackage(locked, audited) {
  assert.equal(locked.version, pin.version)
  assert.equal(locked.integrity, integrity)
  assert.equal(locked.resolved, registry + pin.name + '/-/secure-auth-' + pin.version + '.tgz')
  assert.deepEqual(audited.invalid, [])
  assert.deepEqual(audited.missing, [])
  const matches = audited.verified.filter(p => p.name === pin.name &&
    p.version === pin.version && p.registry === registry && p.location === 'node_modules/' + pin.name)
  assert.equal(matches.length, 1)
  const type = 'https://slsa.dev/provenance/v1'
  const bundles = matches[0].attestationBundles.filter(b => b.predicateType === type)
  assert.equal(bundles.length, 1)
  const statement = JSON.parse(Buffer.from(bundles[0].bundle.dsseEnvelope.payload, 'base64'))
  assert.equal(statement.predicateType, type)
  assert.deepEqual(statement.subject, [{
    name: 'pkg:npm/%40tgoliveira/secure-auth@' + pin.version, digest: { sha512: pin.sha512 }
  }])
  const { buildDefinition, runDetails } = statement.predicate
  assert.deepEqual(buildDefinition.externalParameters.workflow, {
    ref: 'refs/heads/main', repository: source, path: '.github/workflows/publish-secure-auth.yml'
  })
  assert.deepEqual(buildDefinition.resolvedDependencies, [{
    uri: 'git+' + source + '@refs/heads/main', digest: { gitCommit: pin.commit }
  }])
  assert.equal(runDetails.metadata.invocationId, source + '/actions/runs/' + pin.invocation)
}

export async function checkTag(get) {
  const ref = await get('git/ref/tags/' + pin.tag)
  assert.equal(ref.ref, 'refs/tags/' + pin.tag)
  let object = ref.object
  if (object.type === 'tag') {
    assert.match(object.sha, /^[0-9a-f]{40}$/)
    const tag = await get('git/tags/' + object.sha)
    assert.equal(tag.tag, pin.tag)
    object = tag.object
  }
  assert.equal(object.type, 'commit')
  assert.equal(object.sha, pin.commit)
}

if (import.meta.main) {
  const cwd = mkdtempSync(join(tmpdir(), 'op-provenance-'))
  const npm = (...args) => execFileSync('npm', [...args, '--registry=' + registry, '--ignore-scripts'], {
    cwd, maxBuffer: 32 * 1024 * 1024, timeout: 120000, stdio: ['ignore', 'pipe', 'ignore']
  })
  let stage = 'registry installation'
  try {
    writeFileSync(join(cwd, 'package.json'), '{"private":true}')
    npm('install', '--no-audit', '--no-fund', '--legacy-peer-deps', pin.name + '@' + pin.version)
    stage = 'archive integrity, npm signatures and verified build provenance'
    const locked = JSON.parse(readFileSync(join(cwd, 'package-lock.json'))).packages['node_modules/' + pin.name]
    checkPackage(locked, JSON.parse(npm('audit', 'signatures', '--json', '--include-attestations')))
    console.log('PASS ' + stage)
    stage = 'GitHub tag ' + pin.tag
    await checkTag(async path => {
      const res = await fetch('https://api.github.com/repos/' + pin.repository + '/' + path, {
        redirect: 'error', signal: AbortSignal.timeout(15000)
      })
      if (!res.ok) {
        stage += ' HTTP ' + res.status
        throw new Error('tag unavailable')
      }
      return res.json()
    })
    console.log('PASS ' + stage)
  } catch {
    console.error('BLOCKED at ' + stage)
    process.exitCode = 1
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
