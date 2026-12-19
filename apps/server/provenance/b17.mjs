// Read the actual contract and observe the closed Server gate. No generated credentials or requests.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {messageResponse, messageStates, errorStatus} from '../src/message-responses.ts'
import {activationApproved, requireApiKeys} from '../src/activation.mjs'

const api=JSON.parse(readFileSync(new URL('../../../docs/discovery/OUTPOST-DISC-001/contracts/openapi.json',import.meta.url),'utf8'))
const schemas=api.components.schemas
assert.deepEqual(Object.keys(errorStatus).sort(),schemas.Error.properties.code.enum.toSorted())
assert.deepEqual(messageStates,schemas.Message.properties.state.enum)
assert.equal(activationApproved(),false)
const result=await messageResponse({kind:'status', async read(){
  requireApiKeys(true)
  assert.fail('unexpected activation')
}})
assert.equal(result.status,503)
assert.equal(result.headers.get('cache-control'),'no-store')
assert.ok(result.headers.get('x-trace-id'))
const body=await result.json()
assert.deepEqual(Object.keys(body).sort(),schemas.Error.required.toSorted())
assert.equal(body.code,'unavailable')
assert.equal(body.retryable,true)
assert.match(body.correlationId,/^[0-9a-f-]{36}$/)
console.log('PASS B17 OpenAPI states and error vocabulary, closed gate returned redacted 503 with no-store')
