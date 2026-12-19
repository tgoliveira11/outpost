import {createHash,createPrivateKey,createPublicKey,generateKeyPairSync,randomBytes,scryptSync} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {MlKem768OpenEncryptor,MlKem768SealEncryptor} from '@tgoliveira/outpost/adapters'

const requireOk = condition => { if (!condition) throw Error('Recovery check failed') }
const fingerprint = key => createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex')
const derive = (password,salt) => scryptSync(password,salt,32,{N:131072,r:8,p:1,maxmem:256*1024*1024})
export function unlock(record,password) {
  const passphrase=derive(password,Buffer.from(record.salt,'base64'))
  try {
    const privateKey=createPrivateKey({key:Buffer.from(record.encrypted,'base64'),type:'pkcs8',format:'der',passphrase})
    const publicKey=createPublicKey(privateKey)
    requireOk(publicKey.asymmetricKeyType==='ml-kem-768' && fingerprint(publicKey)===record.id &&
      publicKey.export({type:'spki',format:'der'}).toString('base64')===record.spki)
    return {keyId:record.id,privateKey}
  } finally {passphrase.fill(0)}
}
function readPassword(prompt) {
  process.stderr.write(prompt)
  // Fixed shell command. No variable interpolation, history, echo or arguments containing secrets.
  const value=execFileSync('/bin/zsh',['-f','-c','IFS= read -rs secret || exit 1; builtin printf %s "$secret"'],
    {stdio:['inherit','pipe','ignore'],env:{PATH:'/usr/bin:/bin'},maxBuffer:4096})
  process.stderr.write('\n')
  return value
}
import {createHmac,timingSafeEqual} from 'node:crypto'
import {readFileSync,lstatSync,realpathSync,writeFileSync} from 'node:fs'
import {join,isAbsolute} from 'node:path'

function scope(slug) {
  requireOk(typeof slug==='string' && /^[a-z][a-z0-9-]{2,47}$/.test(slug) &&
    !['mlkem','showcase','outpost-showcase'].includes(slug))
  return slug.toUpperCase().replaceAll('-','_')
}
const context=(slug,id,layer)=>({messageId:JSON.stringify(['project-recovery',slug,id,layer]),column:'body'})

// Bind the archive to the owners as well as the recipient public keys.
function authenticate(keys,payload) {
  const hash=createHmac('sha256','Outpost project recovery v1')
  for(const {privateKey} of keys){
    const der=privateKey.export({format:'der',type:'pkcs8'})
    try {hash.update(der)} finally {der.fill(0)}
  }
  const secret=hash.digest()
  try {return createHmac('sha256',secret).update(JSON.stringify(payload)).digest()}
  finally {secret.fill(0)}
}

export async function prepare(slug,keys) {
  scope(slug)
  requireOk(keys.length===2 && keys[0].keyId!==keys[1].keyId)
  const {publicKey,privateKey}=generateKeyPairSync('ml-kem-768')
  const id='v1-'+fingerprint(publicKey)
  const der=privateKey.export({format:'der',type:'pkcs8'}), mac=randomBytes(32)
  try {
    let text=JSON.stringify([der.toString('base64'),mac.toString('base64')])
    for(const [i,key] of keys.entries()){
      const owner=createPublicKey(key.privateKey)
      requireOk(fingerprint(owner)===key.keyId)
      const seal=new MlKem768SealEncryptor(owner,key.keyId)
      text=JSON.stringify(await seal.seal(text,context(slug,id,i)))
    }
    const payload={slug,id,text}
    return {payload,tag:authenticate(keys,payload).toString('base64')}
  } finally {der.fill(0);mac.fill(0)}
}

export async function verify(slug,keys,{payload,tag},consume=()=>{}) {
  scope(slug)
  requireOk(keys.length===2 && keys[0].keyId!==keys[1].keyId && payload.slug===slug &&
    timingSafeEqual(authenticate(keys,payload),Buffer.from(tag,'base64')))
  const {id}=payload
  let text=payload.text
  for(const i of [1,0]){
    text=await new MlKem768OpenEncryptor([keys[i]]).open(JSON.parse(text),context(slug,id,i))
  }
  const [encoded,mac]=JSON.parse(text)
  const der=Buffer.from(encoded,'base64')
  try {
    const privateKey=createPrivateKey({key:der,type:'pkcs8',format:'der'})
    const publicKey=createPublicKey(privateKey)
    requireOk(publicKey.asymmetricKeyType==='ml-kem-768' && 'v1-'+fingerprint(publicKey)===id &&
      Buffer.from(mac,'base64').length===32)
    const nonce=randomBytes(32).toString('hex'), binding=context(slug,id,'probe')
    const challenge=await new MlKem768SealEncryptor(publicKey,id).seal(nonce,binding)
    requireOk(await new MlKem768OpenEncryptor([{keyId:id,privateKey}]).open(challenge,binding)===nonce)
    await consume({slug,id,encoded,mac,spki:publicKey.export({type:'spki',format:'der'}).toString('base64')})
    return id
  } finally {der.fill(0)}
}

const broker='prj_31KsXG5xtApo091jbmdRDJ5dAEZq', server='prj_0zkKIErG8DPoqUAqwQsy564kKST3'
const team='team_cYOYC1tM91CEhDC1x56dgL1y'
export function publish({slug,id,encoded,mac,spki},cli) {
  const name=scope(slug)
  const entries=[
    [broker,'SERVICE_'+name+'_PRIVATE_V1',encoded],
    [broker,'SERVICE_'+name+'_RECOVERED_KEY_ID',id],
    [server,'PROJECT_'+name+'_PUBLIC',spki],
    [server,'PROJECT_'+name+'_MAC',mac],
    [server,'PROJECT_'+name+'_RECOVERED_KEY_ID',id]
  ]
  const inventory=project=>JSON.parse(cli(project,['ls','production','--format','json'])).envs.map(e=>e.key)
  const a=inventory(broker), b=inventory(server)
  requireOk(a.includes('SERVICE_MLKEM_PRIVATE_V1') && b.includes('OUTPOST_MLKEM_PUBLIC_V1'))
  requireOk(entries.every(([,key])=>!a.includes(key)&&!b.includes(key)))
  for(const [project,key,value] of entries){
    const input=Buffer.from(value)
    try {
      cli(project,['add',key,'--environment','production','--yes','--sensitive'],input)
      console.log('Stored',key)
    } finally {input.fill(0)}
  }
}

function read(file) {
  const s=lstatSync(file)
  requireOk(s.isFile() && s.nlink===1 && s.uid===process.getuid() && !(s.mode & 0o077) && s.size<65536)
  return JSON.parse(readFileSync(file,'utf8'))
}
async function main([action,slug,dir,cli,...rest]){
  scope(slug)
  requireOk(['prepare','verify','publish'].includes(action) && rest.length===0 &&
    (action==='publish'?isAbsolute(cli):cli===undefined) && !process.env.VERCEL &&
    process.stdin.isTTY && process.stdout.isTTY)
  process.umask(0o077)
  const info=lstatSync(dir)
  requireOk(info.isDirectory() && realpathSync(dir)===dir && info.uid===process.getuid() && !(info.mode & 0o077))
  const records=read(join(dir,'owner-credentials.json'))
  requireOk(Array.isArray(records) && records.length===2)
  const file=join(dir,slug+'-v1.sealed.json')
  console.log(action,slug,action==='publish'?'PRODUCTION (Server and Broker)':'offline')
  const passwords=[]
  let keys
  try {
    for(const i of [1,2]) passwords.push(readPassword('Password '+i+': '))
    requireOk(!passwords[0].equals(passwords[1]))
    keys=records.map((record,i)=>unlock(record,passwords[i]))
  } finally {for(const password of passwords) password.fill(0)}
  if(action==='prepare'){
    const encrypted=await prepare(slug,keys)
    writeFileSync(file,JSON.stringify(encrypted)+'\n',{mode:0o600,flag:'wx'})
  }
  const upload=data=>publish(data,(project,args,input)=>execFileSync(cli,
    ['env',...args,'--project',project,'--scope',team],
    {input,stdio:['pipe','pipe','pipe'],timeout:45000}))
  const id=await verify(slug,keys,read(file),action==='publish'?upload:undefined)
  console.log('Verified',slug,id)
}
if(import.meta.main) main(process.argv.slice(2)).catch(()=>{
  console.error('Provisioning stopped. Check the local recovery files and production inventory before retrying.')
  process.exitCode=1
})
