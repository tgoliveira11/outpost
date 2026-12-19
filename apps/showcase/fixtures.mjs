import assert from 'node:assert/strict'
import { InMemoryTemplateRenderer } from '@tgoliveira/outpost/adapters'
import { provider, outpost, receipt, id, state, sent } from './sample.mjs'

assert.equal((await outpost.send(receipt)).deduplicated, true)
assert.equal(provider.sent.length, 1)
await outpost.webhook('fake', {
  headers: {},
  rawBody: JSON.stringify({
    type: 'delivered',
    providerMessageId: provider.sent[0].providerMessageId
  })
})
const delivered = (await outpost.get(id)).state
provider.failNext('permanent')
const second = await outpost.send({ ...receipt, idempotencyKey: 'receipt-1043', subject: 'Receipt #1043' })
await outpost.tickSend()
const failed = (await outpost.get(second.id)).state
assert.deepEqual([state, sent, delivered, second.state, failed], ['queued','sent','delivered','queued','failed'])
export const paths = [[state, sent, delivered], [second.state, failed]]
export const renderer = new InMemoryTemplateRenderer([
  { id: 'receipt', version: 1, subject: 'Receipt', html: '<p>Thanks, {{name}}!</p>' }
])
export const preview = (await renderer.render({ id: 'receipt', version: 1, vars: { name: 'Alex & Jo' } })).body.html
assert.equal(preview, '<p>Thanks, Alex &amp; Jo!</p>')
