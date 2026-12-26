// Isolated build only. No HTTP handler, project data, static token or SQL.
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import {put,get,del,BlobPreconditionFailedError} from "@vercel/blob";
import {credentials} from "./probe-auth.mjs";
const auth = credentials();
assert(auth.oidcToken && !auth.token && auth.storeId === process.env.READER_BLOB_STORE_ID);
assert.equal(process.env.VERCEL_ENV,"production");
const options={...auth,access:"private"};
const path=process.argv[2] || "isolated-check/"+randomUUID()+".json";
assert.match(path,/^isolated-check\/[a-f0-9-]{36}\.json$/);
const url="https://"+auth.storeId.replace(/^store_/,"").toLowerCase()+".private.blob.vercel-storage.com/"+path;
async function read(){
  const response=await get(path,{...options,useCache:false});
  if(!response) return null;
  assert.equal(new URL(response.blob.url).href,url);
  return new Response(response.stream).text();
}
async function run(){
  if(process.argv[2]){
    assert.equal(await read(),process.argv[3]);
    return;
  }
  const check=expected=>execFileSync(process.execPath,["oidc-probe.mjs",path,expected],{stdio:"pipe"});
  const write=(value,etag)=>put(path,value,{...options,addRandomSuffix:false,allowOverwrite:!!etag,ifMatch:etag});
  const created=await write("pending");
  try{
    assert.equal(new URL(created.url).href,url);
    check("pending");
    const denied=await fetch(url+"?cache=0",{redirect:"error",cache:"no-store"});
    await denied.body?.cancel();
    assert([401,403,404].includes(denied.status));
    console.log("PASS private pending and anonymous denial");
    const race=await Promise.allSettled(["a","b"].map(x=>write(x,created.etag)));
    const winners=race.filter(x=>x.status==="fulfilled");
    assert.equal(winners.length,1);
    assert(race.some(x=>x.reason instanceof BlobPreconditionFailedError));
    check(race[0].status==="fulfilled"?"a":"b");
    console.log("PASS single CAS winner");
    const winner=winners[0].value;
    await write("withdrawn",winner.etag);
    await assert.rejects(write("stale",winner.etag),BlobPreconditionFailedError);
    check("withdrawn");
    console.log("PASS withdrawal and stale rejection");
  } finally {
    await del(path,auth);
    assert.equal(await read(),null);
    console.log("PASS cleanup");
  }
}
run().catch(error=>{
  console.error("Isolated probe failed",error.constructor.name);
  process.exitCode=1;
});
