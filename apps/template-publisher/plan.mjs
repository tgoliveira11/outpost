import {spawnSync} from 'node:child_process'
import {appendFileSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

const {SOURCE,GOLDENS,GITHUB_SHA,BASE,PREVIOUS_LOCK,GITHUB_OUTPUT}=process.env
for(const input of [SOURCE,GOLDENS]) {
  if(!input?.endsWith('.json') || !input.split('/').every(c=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(c)))
    throw Error('Invalid template path')
}
const git=(...args)=>spawnSync('git',['-C','consumer',...args],{encoding:'utf8',timeout:20000})
if(git('rev-parse','HEAD').stdout?.trim()!==GITHUB_SHA) throw Error('Unexpected source revision')
let changed=true
if(BASE || PREVIOUS_LOCK) {
  if(!/^[a-f0-9]{40}$/.test(BASE) || !/^[a-f0-9]{64}$/.test(PREVIOUS_LOCK) ||
     git('merge-base','--is-ancestor',BASE,GITHUB_SHA).status!==0)
    throw Error('Cannot confirm prior deployment. Reconcile deployment history.')
  // Reproduce the acknowledged release in a separate immutable checkout.
  const prior=spawnSync('git',['-C','previous','rev-parse','HEAD'],{encoding:'utf8'})
  if(prior.stdout?.trim()!==BASE) throw Error('Unexpected previous revision')
  const compile=spawnSync(process.execPath,['tools/apps/compiler/build.mjs','previous/'+SOURCE,
    'previous/'+GOLDENS,BASE,'prior-bundle'],{env:{}})
  if(compile.status!==0) throw Error('Previous compiler or inputs require review')
  const bytes=readFileSync('prior-bundle/lock.json')
  if(createHash('sha256').update(bytes).digest('hex')!==PREVIOUS_LOCK)
    throw Error('Unconfirmed previous deployment')
  const before=JSON.parse(bytes)
  const after=JSON.parse(readFileSync('bundle/lock.json'))
  const diff=git('diff','--quiet','--no-ext-diff','--no-textconv',BASE,GITHUB_SHA,'--',SOURCE,GOLDENS)
  if(diff.status!==0 && diff.status!==1) throw Error('Incomplete comparison. Hold rebuilt release.')
  changed=diff.status===1
  if(changed && (before.id!==after.id || after.version<=before.version))
    throw Error('Changed inputs require a new version of the same family')
}
appendFileSync(GITHUB_OUTPUT,'changed='+changed+'\n')
