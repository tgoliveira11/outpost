// Fail on unreviewed differences from the merged discovery and G2 baseline.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
const cwd=fileURLToPath(new URL('../../../',import.meta.url))
const git=(...args)=>execFileSync('git',args,{cwd})
const initial='ae9d84ee3c8afa91783353916e8890a2c35f3153'
const reviewed='b7bb4a995498052480f77da40b4a00c21c9c2ec3'
const root='docs/discovery/OUTPOST-DISC-001/contracts/'
const files=git('ls-tree','--name-only','-r',initial,root).toString().trim().split('\n')
assert.deepEqual(git('ls-files',root).toString().trim().split('\n'),files)
for(const path of files){
  const current=JSON.parse(readFileSync(cwd+path))
  const base=JSON.parse(git('show',initial+':'+path))
  assert.deepEqual(current,JSON.parse(git('show',reviewed+':'+path)))
  if(path.endsWith('/openapi.json')){
    const before=base.paths['/v1/templates'].put
    const after=current.paths['/v1/templates'].put
    const added=after.parameters.filter(p=>!before.parameters.some(b=>p.name===b.name))
    assert.deepEqual(added.map(p=>[p.in,p.name,p.required]),[
      ['header','X-Outpost-Provenance',true],['header','X-Outpost-Lock',true]])
    before.parameters=[...added,...before.parameters]
    console.log('BREAKING vs G2: PUT /v1/templates requires both proof headers since G6')
  }
  assert.deepEqual(current,base)
}
const changed=git('diff','--name-only','v2.1.1','--','src','agent-mcp','drizzle','package.json',
  'package-lock.json','README.md','AGENTS.md','styles.css','LICENSE').toString()
assert.equal(changed,'')
console.log('PASS reviewed draft delta only, tracked standalone sources unchanged')
if(process.argv[2]){
  const expected='2e930c417e58719ff829d98acebda3391e8f9e2019c534d360983e13ca6e1315'
  assert.equal(createHash('sha256').update(readFileSync(process.argv[2])).digest('hex'),expected)
  console.log('PASS tarball matches published 2.1.1 SHA-256')
}
