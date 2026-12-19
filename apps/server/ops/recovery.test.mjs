// Local rehearsal only. No production key inputs, network, database, or email.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto'
import { MlKem768SealEncryptor, MlKem768OpenEncryptor } from '@tgoliveira/outpost/adapters'
import { messageContext } from '../src/seal.mjs'

function fingerprint(key) {
  return createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex')
}
function pair() {
  const keys = generateKeyPairSync('ml-kem-768')
  return {...keys, keyId: fingerprint(keys.publicKey)}
}
const seal = (person, value, context) =>
  new MlKem768SealEncryptor(person.publicKey, person.keyId).seal(value, context)
const open = (person, envelope, context) =>
  new MlKem768OpenEncryptor([{keyId:person.keyId,privateKey:person.privateKey}]).open(envelope,context)

async function archive(first, second, id, context) {
  if (first.keyId === second.keyId) throw Error('Independent keys required')
  const prior = pair()
  const challenge = randomUUID()
  const probe = await seal(prior, challenge, context)
  const recovery = messageContext(id, prior.keyId)
  const bytes = prior.privateKey.export({format:'der',type:'pkcs8'})
  try {
    const inner = await seal(first, bytes.toString('base64'), recovery)
    const outer = await seal(second, JSON.stringify(inner), recovery)
    return {outer, probe, challenge, priorId:prior.keyId}
  } finally { bytes.fill(0) }
}

test('B16 offline rehearsal requires both ephemeral keys and the previous version', async () => {
  const first = pair(), second = pair(), current = pair()
  const context = messageContext('rehearsal', randomUUID())
  const id = 'offline-restore/' + randomUUID()
  await assert.rejects(archive(first, first, id, context), /Independent/)
  const {outer, probe, challenge, priorId} = await archive(first, second, id, context)
  const recovery = messageContext(id, priorId)
  await assert.rejects(open(current, probe, context))
  await assert.rejects(open(first, outer, recovery))
  await assert.rejects(open(second, outer, messageContext(id, current.keyId)))
  const inner = JSON.parse(await open(second, outer, recovery))
  await assert.rejects(open(second, inner, recovery))
  const der = Buffer.from(await open(first, inner, recovery), 'base64')
  try {
    const privateKey = createPrivateKey({key:der,format:'der',type:'pkcs8'})
    assert.equal(fingerprint(createPublicKey(privateKey)), priorId)
    const restored = {keyId:priorId, privateKey}
    await assert.rejects(open(restored, probe, messageContext('other',randomUUID())))
    assert.equal(await open(restored, probe, context), challenge)
  } finally { der.fill(0) }
})
