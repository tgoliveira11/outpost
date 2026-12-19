// Offline only. No network, environment passwords, key display or plaintext files.
import {createHash,createPrivateKey,createPublicKey,generateKeyPairSync,randomBytes,scryptSync} from 'node:crypto'
import {mkdirSync,writeFileSync,readFileSync,lstatSync,existsSync,realpathSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {productionKeyId} from '../../src/seal.mjs'
import {MlKem768OpenEncryptor,MlKem768SealEncryptor} from '@tgoliveira/outpost/adapters'

const requireOk = condition => { if (!condition) throw Error('Recovery check failed') }
const fingerprint = key => createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex')
const derive = (password,salt) => scryptSync(password,salt,32,{N:131072,r:8,p:1,maxmem:256*1024*1024})
function protect(password) {
  const salt=randomBytes(32), passphrase=derive(password,salt)
  try {
    const {publicKey,privateKey}=generateKeyPairSync('ml-kem-768')
    const encrypted=privateKey.export({type:'pkcs8',format:'der',cipher:'aes-256-cbc',passphrase})
    return {salt:salt.toString('base64'),encrypted:encrypted.toString('base64'),
      spki:publicKey.export({type:'spki',format:'der'}).toString('base64'),id:fingerprint(publicKey)}
  } finally {passphrase.fill(0)}
}
function unlock(record,password) {
  const passphrase=derive(password,Buffer.from(record.salt,'base64'))
  try {
    const privateKey=createPrivateKey({key:Buffer.from(record.encrypted,'base64'),type:'pkcs8',format:'der',passphrase})
    const publicKey=createPublicKey(privateKey)
    requireOk(publicKey.asymmetricKeyType==='ml-kem-768' && fingerprint(publicKey)===record.id &&
      publicKey.export({type:'spki',format:'der'}).toString('base64')===record.spki)
    return {keyId:record.id,privateKey}
  } finally {passphrase.fill(0)}
}
const context=(id,layer)=>({messageId:'outpost-recovery/'+id+'/'+layer,column:'body'})
async function restore(envelope,keys,id) {
  const open = (key,data,layer) => new MlKem768OpenEncryptor([key]).open(data,context(id,layer))
  const inner=JSON.parse(await open(keys[1],envelope,2))
  const der=Buffer.from(await open(keys[0],inner,1),'base64')
  try {
    const privateKey=createPrivateKey({key:der,type:'pkcs8',format:'der'})
    const publicKey=createPublicKey(privateKey)
    requireOk(publicKey.asymmetricKeyType==='ml-kem-768' && 'v1-'+fingerprint(publicKey)===id)
    const nonce=randomBytes(32).toString('hex')
    const probe=await new MlKem768SealEncryptor(publicKey,id).seal(nonce,context(id,0))
    requireOk(await open({keyId:id,privateKey},probe,0)===nonce)
  } finally {der.fill(0)}
}
function readPassword(prompt) {
  process.stderr.write(prompt)
  // Fixed shell command. No variable interpolation, history, echo or arguments containing secrets.
  const value=execFileSync('/bin/zsh',['-f','-c','IFS= read -rs secret || exit 1; builtin printf %s "$secret"'],
    {stdio:['inherit','pipe','ignore'],env:{PATH:'/usr/bin:/bin'},maxBuffer:4096})
  process.stderr.write('\n')
  return value
}
async function main(){
  const batch=process.argv[2]==='--projects' && process.argv.length===3
  requireOk(process.stdin.isTTY && process.stdout.isTTY && (batch || process.argv.length===2) && !process.env.VERCEL)
  const dir=join(homedir(),'Documents','Outpost Recovery')
  process.umask(0o077)
  if (!existsSync(dir)) mkdirSync(dir,{mode:0o700})
  const info=lstatSync(dir)
  requireOk(info.isDirectory() && realpathSync(dir)===dir && info.uid===process.getuid() && !(info.mode & 0o077))
  const path=join(dir,'owner-credentials.json'), backup=join(dir,'outpost-v1.sealed.json')
  const create=!existsSync(path)
  const save=(file,obj)=>writeFileSync(file,JSON.stringify(obj)+'\n',{mode:0o600,flag:'wx'})
  const read=file=>{const s=lstatSync(file);requireOk(s.isFile() && s.nlink===1 && s.uid===process.getuid() && !(s.mode & 0o077) && s.size<65536);return JSON.parse(readFileSync(file,'utf8'))}
  if(batch)requireOk(!create)
  if(create) requireOk(!existsSync(backup) && !existsSync(join(dir,'public.json')))
  console.log(create?'Create two recovery credentials. Keep the passwords in separate places.':'Verify recovery credentials locally.')
  console.log('Use two different long passwords (20+ characters each). Input is hidden. Never share them.')
  const secrets=[]
  try{
    for(const i of [1,2]){
      const secret=readPassword('Password '+i+': ')
      secrets.push(secret)
      requireOk([...secret.toString('utf8')].length>=20 && secret.toString('utf8').trim().length>=20)
      if(create){
        const again=readPassword('Confirm password '+i+': ')
        try{requireOk(secret.equals(again))}finally{again.fill(0)}
      }
    }
    requireOk(!secrets[0].equals(secrets[1]))
    const records=create?secrets.map(protect):read(path)
    requireOk(records.length===2 && records[0].id!==records[1].id)
    const keys=records.map((r,i)=>unlock(r,secrets[i]))
    const manifest={keyId:productionKeyId,recipients:records.map(({id,spki})=>({id,spki}))}
    if(create) save(path,records)
    const pub=join(dir,'public.json')
    if(!existsSync(pub)) save(pub,manifest)
    requireOk(JSON.stringify(read(pub))===JSON.stringify(manifest))
    if(batch){
      const pins=read(join(dir,'project-pins.json'))
      requireOk(Array.isArray(pins) && pins.length>0 && pins.length<=32)
      const ids=new Set([productionKeyId]),projects=new Set()
      for(const {slug,keyId,archive} of pins){
        requireOk(typeof slug==='string' && /^[a-z][a-z0-9-]{2,47}$/.test(slug) && !projects.has(slug))
        requireOk(typeof keyId==='string' && /^v1-[a-f0-9]{64}$/.test(keyId) && !ids.has(keyId))
        const file=join(dir,slug+'-v1.sealed.json')
        const envelope=read(file)
        requireOk(createHash('sha256').update(readFileSync(file)).digest('hex')===archive)
        await restore(envelope,keys,keyId)
        projects.add(slug)
        ids.add(keyId)
        console.log('Offline challenge passed for',slug)
      }
      save(join(dir,'projects-verified-'+Date.now()+'.json'),{pins,checkedAt:new Date().toISOString()})
      return console.log('Project recovery verified. Keep the entire recovery folder offline.')
    }
    if(!existsSync(backup)) return console.log('Credentials ready. Backup and restore are still pending.')
    await restore(read(backup),keys,productionKeyId)
    save(join(dir,'verified-'+Date.now()+'.json'),{keyId:productionKeyId,archive:createHash('sha256').update(readFileSync(backup)).digest('hex'),checkedAt:new Date().toISOString()})
    console.log('Previous key fingerprint and offline challenge verified. Keep the entire recovery folder offline.')
  }finally{for(const s of secrets)s.fill(0)}
}
if(process.argv[2]==='--self-test' && process.argv.length===3){
  const passwords=[randomBytes(32),randomBytes(32)],records=passwords.map(protect)
  const keys=records.map((r,i)=>unlock(r,passwords[i]))
  let denied=false
  try{unlock(records[0],passwords[1])}catch{denied=true}
  requireOk(denied)
  const pair=generateKeyPairSync('ml-kem-768'), id='v1-'+fingerprint(pair.publicKey)
  const seal=(i,text)=>new MlKem768SealEncryptor(createPublicKey(keys[i].privateKey),keys[i].keyId).seal(text,context(id,i+1))
  const der=pair.privateKey.export({type:'pkcs8',format:'der'})
  const outer=await seal(1,JSON.stringify(await seal(0,der.toString('base64'))))
  der.fill(0)
  await restore(outer,keys,id)
  console.log('PASS offline ephemeral credential setup, wrong password rejection and challenge')
}else{
  try{await main()}catch{console.error('Recovery stopped. Check folder permissions, password length, differences and confirmation. Existing files were not replaced.');process.exitCode=1}
}
