// Dedicated process. Only the temporary restricted connection reaches this process.
import pg from 'pg'
import {claimNext,evaluate} from '../src/queue.ts'

process.once('message',async ({connectionString,identity,phase})=>{
  const pool=new pg.Pool({connectionString,max:1,connectionTimeoutMillis:10000})
  try{
    const claim=await claimNext(pool,identity)
    if(typeof claim==='string')throw Error()
    const {ticket,...lease}=claim
    if(phase==='after' && await evaluate(claim)!=='denied')throw Error()
    process.send({lease})
    // The supervisor ends this process before any completion write.
    setTimeout(()=>process.exit(2),15000)
  }catch(e){
    process.send({error:/^[0-9A-Z]{5}$/.test(e.code)?e.code:'incomplete'})
    await pool.end()
    process.exit(1)
  }
})
