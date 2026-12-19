import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { prepare } from '../../src/http.ts'
import { renderTemplate } from '../../src/renderer.ts'

const fixture = file => JSON.parse(readFileSync(new URL(
  '../../../../docs/discovery/OUTPOST-DISC-001/contracts/' + file, import.meta.url)))
const manifest = fixture('manifest.example.json')
const registered = fixture('examples.json').registered
const host = {senderId: registered.senderId, maxLifetimeMs: 120000,
  domainKey: Buffer.alloc(32, 1), destination: () => ({recipientMac:'fixture',accountMac:'fixture'})}
const bytes = value => Buffer.from(JSON.stringify(value))

test('T42 compare equivalent receipts and reject inline at the Server boundary', t => {
  const {template, ...envelope} = registered
  envelope.expiresAt = new Date(Date.now() + 60000).toISOString()
  const {vars, ...reference} = template
  for (const key of Object.keys(reference)) assert.equal(manifest[key], reference[key])
  const output = renderTemplate(manifest, vars)
  assert.equal(output.html, '<p>Order A42</p>')
  const raw = bytes({...envelope, kind:'raw', ...output})
  const pinned = bytes({...envelope, template})
  const inline = bytes({...envelope, kind:'inline', manifest, vars})
  assert.equal(prepare(raw,host).prepared.registered,false)
  assert.equal(prepare(pinned,host).prepared.registered,true)
  assert.throws(() => prepare(inline,host), /^Error: invalid$/)
  assert.throws(() => prepare(bytes({...envelope,template:{...template,manifest}}),host), /^Error: invalid$/)
  t.diagnostic(JSON.stringify({raw:raw.length, registered:pinned.length, inline:inline.length}))
  assert.ok(inline.length > Math.max(raw.length, pinned.length))
})
