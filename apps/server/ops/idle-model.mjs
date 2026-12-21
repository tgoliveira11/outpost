// Offline discrete-event sensitivity analysis. No network, database or production imports.
import assert from 'node:assert/strict'

const minute = 60_000, hour = 60 * minute, lease = 85_000
const stats = values => {
  if (!values.length) return { n: 0 }
  const sorted = values.toSorted((a,b) => a-b)
  const at = p => sorted[Math.ceil(values.length*p)-1]
  return { n: values.length, p50: at(.5), p95: at(.95), p99: at(.99),
    max: at(1), samples: values.length < 20 ? values : undefined }
}

function simulate(guard, inputs, {until = 5*minute, switchAt = Infinity, fair = false,
  monitor = false, tab = 'closed', consumers = 8} = {}) {
  const rows = [], events = [], activity = [], attempts = new Map(), accepted = new Set()
  const waiting = []
  let now = 0, free = consumers, consecutive = 0, checks = 0, empty = 0, lost = 0
  const schedule = (time,run) => {
    assert(time >= now)
    if (time < until) events.push({time,run})
  }
  const touch = () => activity.push(now)
  function finish(r) {
    r.result = now
    if (['429','5xx','timeout','permanent'].includes(r.fault)) {
      r.state = 'held'
      r.resolved = now
    } else {
      accepted.add(r.key)
      r.accept = now
      if (r.fault !== 'afterAccept') {
        r.receipt = now + 20
        schedule(r.receipt, () => { touch(); r.state = 'sent'; r.resolved = now })
      }
      schedule(now + 400, () => { r.delivery = now })
    }
    release()
  }
  function release() {
    free++
    if (waiting.length) schedule(now,waiting.shift())
  }
  function claim() {
    if (!free) { waiting.push(claim); return }
    touch()
    for (const r of rows) {
      if (r.end <= now) {
        if (r.state === 'leased') r.state = 'queued'
        if (['attempted','signed'].includes(r.state)) { r.state = 'held'; r.resolved = now }
      }
      if (r.state === 'queued' && r.expiry <= now) r.state = 'expired'
    }
    const ready = rows.filter(r => r.state === 'queued' && r.due <= now && r.expiry > now + 12_000)
      .sort((a,b) => a.commit-b.commit)
    const r = (fair && ready.find(item => item.critical === (consecutive < 3))) || ready[0]
    if (!r) { empty++; return }
    consecutive = r.critical ? consecutive+1 : 0
    free--
    r.state = 'leased'
    r.claim = now
    r.end = Math.min(now+lease,r.expiry)
    if (r.fault === 'leased' && !r.crashed) { r.crashed = true; release(); return }
    schedule(now + 120, () => {
      r.state = 'signed'
      if (r.fault === 'signed') { release(); return }
      schedule(now + 80, () => {
        assert(now >= r.commit && now >= r.due && now < r.expiry)
        assert.equal(r.state,'signed')
        assert.equal(r.owner,r.project)
        assert(!attempts.has(r.key))
        attempts.set(r.key,now)
        r.attempt = now
        r.state = 'attempted'
        schedule(now + (r.fault === 'timeout' ? 8000 : 100), () => finish(r))
      })
    })
  }
  function check(r) {
    if (now >= switchAt) return
    checks++
    touch()
    if (!['busy','queued','leased','signed','attempted'].includes(r.state)) return
    if (r.state !== 'busy') schedule(now,claim)
    schedule(now+10_000,()=>check(r))
  }
  for (let t=0;t<until;t+=minute) {
    if (!guard || t>=switchAt) schedule(t,claim)
    if (monitor) schedule(t,touch)
  }
  if (tab !== 'closed') schedule(0,touch)
  for (const [i,opts] of inputs.entries()) {
    const r = {start:1000, project:'A', id:i, critical:false, expiry:Infinity, ...opts}
    r.owner ??= r.project
    r.key = r.project+'/'+r.id
    r.state = 'new'
    rows.push(r)
    schedule(r.start,()=>{
      touch()
      const pre = r.start + (r.cold ? 850 : 50)
      if (r.owner !== r.project) { r.state = 'denied'; return }
      const armed = guard && pre < switchAt
      if (armed && r.fault === 'unavailable') { r.state = 'rejected'; return }
      r.state = 'busy'
      if (armed) schedule(pre+10_000,()=>check(r))
      schedule(pre+(armed ? 40 : 0)+(r.slow ? 24_000 : 0),()=>{
        if (r.fault === 'rollback') { r.state = 'rolledBack'; return }
        r.state = 'queued'
        r.commit = now
        r.response = now+25
        r.due ??= now
        if (r.cancel) schedule(r.cancel,()=>{ if (r.state === 'queued') r.state = 'cancelled' })
        if (['lost','unavailable'].includes(r.fault)) { lost++; return }
        schedule(now+25,claim)
        if (r.repeat) for (const offset of [5, 40, 700]) schedule(now+offset,claim)
      })
    })
  }
  while (events.length) {
    events.sort((a,b)=>a.time-b.time)
    const event = events.shift()
    now = event.time
    event.run()
  }
  for (const r of rows) {
    assert(['sent','held','expired','cancelled','denied','rolledBack','rejected'].includes(r.state))
    if (r.state === 'sent') assert(accepted.has(r.key) && r.receipt !== undefined)
    if (r.state !== 'sent' && r.state !== 'held') assert(!attempts.has(r.key))
  }
  assert.equal(attempts.size,rows.filter(r=>r.attempt!==undefined).length)
  let awakeUntil = 300_000, sleep = 0
  for (const time of [...activity,until]) {
    sleep += Math.max(0,time-awakeUntil)
    awakeUntil = time+300_000
  }
  const byClass = {}
  for (const c of new Set(rows.map(r=>r.critical ? 'critical':'ordinary'))) {
    const group = rows.filter(r=>r.critical === (c==='critical'))
    const delta = (to,from) => stats(group.filter(r=>r[to]!=null && r[from]!=null).map(r=>r[to]-r[from]))
    byClass[c] = {httpToResponse:delta('response','start'),apiToCommit:delta('commit','start'),commitToClaim:delta('claim','commit'),
      claimToAttempt:delta('attempt','claim'),commitToAttempt:delta('attempt','commit'),
      httpToAttempt:delta('attempt','start'),dueToAttempt:delta('attempt','due'),
      attemptToResult:delta('result','attempt'),commitToResolution:delta('resolved','commit'),
      attemptToAccept:delta('accept','attempt'),acceptToReceipt:delta('receipt','accept'),
      acceptToDelivery:delta('delivery','accept')}
  }
  return {checks,empty,lost,sleep,attempts:attempts.size,accepted:accepted.size,
    committed:rows.filter(r=>r.commit!==undefined).length,
    states:rows.length<20 ? rows.map(r=>r.state) : undefined,byClass}
}

function test(name,rows,options,verify) {
  for (const guard of [false,true]) {
    const results = simulate(guard,rows,options)
    verify(results,guard)
    console.log(JSON.stringify({simulation:true,ms:true,name,guard,...results}))
  }
}
for (const tab of ['closed','visible','hidden']) for (const monitor of [false,true]) {
  test('idle-'+tab+(monitor?'-monitor':''),[],{until:hour,tab,monitor},(x,g)=>{
    assert.equal(x.sleep,g && !monitor ? 55*minute : 0)
    assert.equal(x.empty,g ? 0 : 60)
  })
}
const batch = Array.from({length:100},(_,i)=>({project:i%2 ? 'A':'B', id:Math.floor(i/2)}))
for (const critical of [true,false]) {
  test(critical?'warm-critical':'warm-ordinary',batch.map((r,i)=>({...r,start:1000+i*1000,critical})),{},
    x=>assert.equal(x.accepted,100))
}
test('cold-reset',[{critical:true,cold:true,start:6*minute+1}],{until:8*minute},x=>assert.equal(x.accepted,1))
test('burst',batch,{},x=>assert.equal(x.accepted,100))
for (const fair of [false,true]) {
  test(fair?'priority-counterfactual':'fifo-reset',[...batch,{critical:true,start:1100,id:100}],{fair},
    x=>assert.equal(x.accepted,101))
}
test('bounded-fairness-counterfactual',batch.map((r,i)=>({...r,critical:i%5!==4})),{fair:true,consumers:1},x=>{
  assert.equal(x.accepted,100)
  assert.equal(x.byClass.ordinary.commitToAttempt.n,20)
  assert(x.byClass.ordinary.commitToAttempt.max < 24_000)
})
test('reordered',[{fault:'rollback'},{repeat:true},{slow:true,fault:'lost'}],{},x=>{
  assert.deepEqual(x.states,['rolledBack','sent','sent'])
  assert.equal(x.accepted,2)
})
for (const fault of ['lost','unavailable','leased','signed','afterAccept','429','5xx','timeout','permanent']) {
  test(fault,[{fault}],{},(x,g)=>{
    const expected = fault==='unavailable' && g ? 'rejected' :
      ['lost','unavailable','leased'].includes(fault) ? 'sent' : 'held'
    assert.deepEqual(x.states,[expected])
    assert.equal(x.attempts,+(expected!=='rejected' && fault!=='signed'))
    assert.equal(x.accepted,+(expected==='sent'||fault==='afterAccept'))
  })
}
test('schedule-counterfactual',[{due:135_000},{start:2000,due:45_000},{due:85_000,cancel:3000},
  {due:75_000,expiry:60_000}],{},x=>assert.deepEqual(x.states,['sent','sent','cancelled','expired']))
test('isolation',[{project:'A',id:1},{project:'B',id:1},{project:'A',owner:'B',id:2}],{},
  x=>assert.deepEqual(x.states,['sent','sent','denied']))
test('rollback-worker',[{fault:'leased'},{fault:'lost'},{due:95_000},{fault:'afterAccept'}],
  {switchAt:5000},x=>assert.deepEqual(x.states,['sent','sent','sent','held']))
