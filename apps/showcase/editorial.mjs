import { readFileSync } from 'node:fs'

const sample = readFileSync(new URL('./sample.mjs', import.meta.url), 'utf8').split('export {')[0].trim()
const scenarios = readFileSync(new URL('./fixtures.mjs', import.meta.url), 'utf8')
  .split('assert.equal(provider.sent.length, 1)')[1].split('export const paths')[0].trim()
const start = [
  'Use Node.js 20 and install `@tgoliveira/outpost@2.1.1` in a scratch project. Save this as `demo.mjs` and run `node demo.mjs`. Everything runs in memory with a fake provider.',
  '```js', sample, '```'
].join('\n\n')
const guides = [
  {
    title: 'Queue a receipt with Outpost Standalone',
    slug: 'queue-a-receipt-with-outpost',
    excerpt: 'See where acceptance ends and provider dispatch begins using a local fake provider.',
    contentMarkdown: [start, 'The first state is `queued`. The worker tick calls the provider. A `sent` response means provider acceptance. Delivery requires a separate event.',
      'Try calling `await outpost.send(receipt)` again in the same process. Inspect `deduplicated` and `provider.sent.length`. You should see true and one. Restarting discards the in-memory ledger. Use durable storage and a stable secret for persistent applications.'].join('\n\n')
  },
  {
    title: 'Test delivery and permanent failure locally',
    slug: 'test-outpost-delivery-and-permanent-failure',
    excerpt: 'Exercise a simulated delivery callback and a permanent rejection without sending real email.',
    contentMarkdown: [start, 'Append the following block to the same file and run it again. The unsigned event belongs only to the fake provider. Use verified webhook adapters for real callbacks.',
      '```js', "import assert from 'node:assert/strict'", scenarios, '```',
      'The first receipt advances to delivered. The second uses a distinct key and ends in failed. Change the expected final state to sent and rerun to see the assertion catch the mismatch.'].join('\n\n')
  }
]
process.stdout.write(JSON.stringify(guides.map(fields => ({ fields })), null, 2) + '\n')
