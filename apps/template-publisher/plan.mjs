import {spawnSync} from 'node:child_process'
import {appendFileSync} from 'node:fs'

const {SOURCE,GOLDENS,GITHUB_SHA,BASE,GITHUB_OUTPUT}=process.env
for(const input of [SOURCE,GOLDENS]) {
  if(!input?.endsWith('.json') || !input.split('/').every(c=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(c)))
    throw Error('Invalid template path')
}
const git=(...args)=>spawnSync('git',['-C','consumer',...args],{encoding:'utf8',timeout:20000})
if(git('rev-parse','HEAD').stdout?.trim()!==GITHUB_SHA) throw Error('Unexpected source revision')
// Both inputs are self-contained. There are no external layouts or translation imports.
const unchanged=/^[a-f0-9]{40}$/.test(BASE) &&
  git('merge-base','--is-ancestor',BASE,GITHUB_SHA).status===0 &&
  git('diff','--quiet','--no-ext-diff','--no-textconv',BASE,GITHUB_SHA,'--',SOURCE,GOLDENS).status===0
appendFileSync(GITHUB_OUTPUT,'changed='+!unchanged+'\n')
