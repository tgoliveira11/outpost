import assert from 'node:assert/strict'
import {copyFileSync,mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {canonical,manifestDigest} from '../server/src/renderer.ts'

const revision='4166ed2998696c214d407cf4b8ce8477d06b450e'
const tool=fileURLToPath(new URL('./build.mjs',import.meta.url))
function build() {
  const cwd=mkdtempSync(join(tmpdir(),'outpost-b28-'))
  try {
    for(const path of ['../server/templates/gate-closed.json','../server/templates/notice.mjs','gate-closed.golden.json'])
      copyFileSync(new URL(path,import.meta.url),join(cwd,path.split('/').at(-1)))
    const invoke=input=>spawnSync(process.execPath,[tool,input,'gate-closed.golden.json',revision,'out'],{cwd,env:{},encoding:'utf8'})
    const refused=invoke('notice.mjs')
    assert.equal(refused.status,1)
    assert.match(refused.stderr,/mode A/)
    const result=invoke('gate-closed.json')
    assert.equal(result.status,0,result.stderr)
    const dir=join(cwd,'out')
    const files=Object.fromEntries(readdirSync(dir).map(name=>[name,readFileSync(join(dir,name),'utf8')]))
    const lock=JSON.parse(files['lock.json'])
    assert.equal(canonical(lock),files['lock.json'])
    assert.deepEqual(Object.keys(lock.locales),['en','pt-BR'])
    for(const [locale,digest] of Object.entries(lock.locales)) {
      const bytes=files[digest+'.json']
      const artifact=JSON.parse(bytes)
      assert.equal(artifact.locale,locale)
      assert.equal(artifact.digest,digest)
      assert.equal(manifestDigest(artifact),digest)
      assert.equal(canonical(artifact),bytes)
    }
    return files
  } finally {
    rmSync(cwd,{recursive:true,force:true})
  }
}
const first=build()
assert.deepEqual(build(),first)
for(const [name,bytes] of Object.entries(first)) console.log(name,Buffer.byteLength(bytes))
console.log('PASS two clean builds, lock, locale digests, golden renders and executable source refusal')
