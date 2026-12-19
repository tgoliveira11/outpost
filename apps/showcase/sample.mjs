import { randomBytes } from 'node:crypto'
import { createOutpost } from '@tgoliveira/outpost'
import {
  inMemoryRepositories, FakeEmailProvider
} from '@tgoliveira/outpost/testing'

const provider = new FakeEmailProvider()
const outpost = createOutpost({
  repositories: inMemoryRepositories(),
  providers: [provider],
  recipientHmacKey: randomBytes(32).toString('hex')
})

const receipt = {
  idempotencyKey: 'receipt-1042',
  to: 'alex@example.com',
  subject: 'Receipt #1042',
  text: 'Thank you for your order!'
}
const { id, state } = await outpost.send(receipt)
await outpost.tickSend()
const sent = (await outpost.get(id)).state
console.log(state, sent) // queued sent

export { provider, outpost, receipt, id, state, sent }
