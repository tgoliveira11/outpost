// Public route checks. No credentials, mailbox access or form submissions.
const origin='https://outpost-server.vercel.app'
const paths=[
  ['/register',200,'Set up access'],['/login',200,'Sign in'],['/admin',307],
  ['/login?step=password',200,'Sign in'],['/login/2fa',307],
  ['/admin/passkeys',307],['/api/account/passkeys',403],['/signed-out',200],['/forgot-password',200,'Request a password link'],
  ['/api/auth/session',200],['/api/auth/providers',200],['/api/health',200],['/',200],
  ['/api/control/revoke',405],['/v1/messages',404],['/api/admin/api-keys',404],['/api/auth/admin/api-keys',404]
]
for(const [path,status,label] of paths){
  const r=await fetch(origin+path,{redirect:'manual',signal:AbortSignal.timeout(25000)})
  const body=await r.text()
  let ok=r.status===status && !/postgres(?:ql)?:\/\/|@gmail\.com/i.test(body)
  if(label)ok &&= body.includes(label)&&body.includes('<form')&&r.headers.get('x-frame-options')==='DENY'
  if(status===307){
    const expected = path==='/login/2fa' ? '/login?error=expired_challenge' : '/login'
    ok &&= new URL(r.headers.get('location'),origin).href===origin+expected
  }
  if(path==='/login'||path==='/login?step=password'){
    const markup=body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')
    const password=path.includes('step=password')
    const block=markup.match(/<div\b[^>]*id="login-password-block"[^>]*>/)?.[0]
    ok &&= !!block && /\shidden\b/.test(block)!==password &&
      markup.includes('id="login-email"') && markup.includes('id="login-password"') &&
      markup.includes('Checking passkey support')
  }
  if(path==='/signed-out')ok &&=body.includes('Signed out')&&!/<(?:form|input)\b/i.test(body)
  if(path==='/api/auth/session')ok &&=body==='{}'
  if(path==='/api/auth/providers')ok &&=Object.keys(JSON.parse(body)).join()==='login-token'
  if(path==='/api/health'){
    const storage=r.headers.get('x-outpost-storage')
    console.log('Central storage',storage)
    ok &&= storage === 'ml-kem-768'
  }
  if(path==='/'||path==='/api/health')ok &&=JSON.parse(body).messaging==='disabled' && /no-store/.test(r.headers.get('cache-control'))
  console.log(ok?'PASS':'FAIL',path,r.status)
  if(!ok)process.exitCode=1
}
for(const [method,status] of [['HEAD',200],['POST',405]]){
  const r=await fetch(origin+'/api/health',{method,redirect:'manual',signal:AbortSignal.timeout(25000)})
  if(r.status!==status)process.exitCode=1
  console.log(method,'health',r.status)
}
