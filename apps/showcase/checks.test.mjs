import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'

const read = file => readFileSync(file, 'utf8')
const pkg = JSON.parse(read('node_modules/@tgoliveira/outpost/package.json'))
const base = 'https://outpost.tgoliveira11.tech'
const routes = ['','start','reliability','providers','security','operations','agents','templates','reference','community','roadmap']
const urls = routes.map(key => base + '/' + (key ? key+'/' : ''))

test('uses the reviewed published exports', () => {
  assert.equal(pkg.version,'2.1.1')
  assert.deepEqual(Object.keys(pkg.exports).sort(), [
    '.', './adapters', './admin', './agent-mcp', './drizzle', './next', './react',
    './react/client', './styles.css', './testing', './workers'
  ])
})

function build(t, env) {
  const cwd = mkdtempSync(join(tmpdir(), 'showcase-'))
  t.after(() => rmSync(cwd, {recursive:true, force:true}))
  execFileSync(process.execPath, ['--input-type=module','-e', `
    globalThis.fetch = () => { throw Error('unexpected network request') }
    await import(${JSON.stringify(new URL('./build.mjs', import.meta.url).href)})
  `], {cwd, env:{...process.env, VERCEL_ENV:env}})
  return Object.fromEntries(readdirSync(join(cwd,'dist'),{recursive:true})
    .filter(name => name.includes('.'))
    .map(name => [name, read(join(cwd,'dist',name))]))
}

test('clean deterministic production builds, links, metadata and isolated preview', t => {
  const prod = build(t,'production')
  assert.deepEqual(prod, build(t,'production'))
  const preview = build(t,'preview')
  assert.match(prod['404.html'],/noindex/)
  assert.match(prod['robots.txt'],/Allow: \/\nSitemap:/)
  assert.deepEqual([...prod['sitemap.xml'].matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1]),urls)
  assert.doesNotMatch(prod['llms.txt'],/roadmap|preview/i)
  assert.match(prod['llms.txt'],/2\.1\.1/)
  const titles = new Set(), descriptions = new Set()
  for (const url of urls) {
    const file = new URL(url).pathname.slice(1)+'index.html'
    const html = prod[file]
    assert.match(preview[file],/name="robots" content="noindex"/)
    assert.doesNotMatch(html,/noindex|opk_|BEGIN PRIVATE KEY|re_[a-zA-Z0-9]{20}/)
    assert.match(html,/v2\.1\.1/)
    titles.add(html.match(/<title>(.+?)<\/title>/)[1])
    descriptions.add(html.match(/name="description" content="(.+?)"/)[1])
    assert.equal(html.match(/rel="canonical" href="(.+?)"/)[1],url)
    const data = JSON.parse(html.match(/application\/ld\+json">(.+?)<\/script>/)[1])
    assert.equal(data.url,url)
    assert.equal(data.about.version,pkg.version)
    for (const [,link] of html.matchAll(/(?:href|src)="(.+?)"/g)) {
      const target = new URL(link,url)
      if (target.origin !== base) continue
      const name = target.pathname.slice(1) + (target.pathname.endsWith('/')?'index.html':'')
      assert.ok(prod[name],link)
      if (target.hash) assert.ok(prod[name].includes('id="'+target.hash.slice(1)+'"'),link)
    }
  }
  assert.equal(titles.size, urls.length)
  assert.equal(descriptions.size, urls.length)
  assert.deepEqual(Object.keys(prod).filter(name => name.endsWith('.js')),['demo.js'])
  assert.ok(gzipSync(prod['demo.js']).length < 150*1024)
})

test('demo steps, restart and scenario reset in a context without network APIs', () => {
  const makeGroup = (id, ...states) => ({
    id, rows:[{}, ...states.map(textContent => ({
      cells:[{textContent}, {textContent:'detail'}],
      setAttribute(){}, removeAttribute(){}
    }))]
  })
  const tBodies = [makeGroup('path0','queued','sent','delivered'), makeGroup('path1','queued','failed')]
  tBodies.namedItem = id => tBodies.find(body => body.id === id)
  const events = {addEventListener(type,handler){this[type]=handler}}
  const nodes = {
    '#trace':{tBodies}, '#next':{...events}, '#scenario':{...events,value:'path0'},
    '#controls':{hidden:true}, '#result':{}
  }
  runInNewContext(read('demo.js'), {document:{querySelector:id => nodes[id]}})
  for (const state of ['queued','sent','delivered','queued']) {
    assert.equal(nodes['#result'].textContent,state+' — detail')
    nodes['#next'].click()
  }
  nodes['#scenario'].value = 'path1'
  nodes['#scenario'].change()
  assert.equal(tBodies[0].hidden,true)
  assert.equal(nodes['#result'].textContent,'queued — detail')
  nodes['#next'].click()
  assert.equal(nodes['#result'].textContent,'failed — detail')
})

test('PostForge draft arguments contain runnable local examples', () => {
  const drafts = JSON.parse(execFileSync(process.execPath, ['editorial.mjs'], {encoding:'utf8'}))
  assert.equal(new Set(drafts.map(d => d.fields.slug)).size, 2)
  for (const draft of drafts) {
    assert.deepEqual(Object.keys(draft), ['fields'])
    const {slug,title,excerpt,contentMarkdown} = draft.fields
    assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/)
    for (const [value,limit] of [[slug,200],[title,300],[excerpt,1000],[contentMarkdown,250000]]) {
      assert.ok(value.trim() && value.length <= limit)
    }
    const script = [...contentMarkdown.matchAll(/```js\n([\s\S]*?)\n```/g)].map(m => m[1]).join('\n')
    if (slug.startsWith('test-')) assert.match(script, /assert.deepEqual/)
    assert.equal(execFileSync(process.execPath, ['--input-type=module'], {input:script, encoding:'utf8'}).trim(), 'queued sent')
  }
})
