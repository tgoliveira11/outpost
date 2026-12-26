import {readPrimary} from "./catalog-read";
import {attempts} from "./transport";
import {randomUUID} from "node:crypto";
import {catalogOidc} from "./catalog-oidc";
import {initializeObject,readObject,replaceObject} from "./catalog-store";
import {del, get, head, BlobPreconditionFailedError} from "@vercel/blob";
import assert from "node:assert/strict";

const instance = (globalThis.__probeId ??= randomUUID());
const namespace = "NAMESPACE_UUID";
const url = process.env.READER_CATALOG_ORIGIN + "/reader-catalog/" + namespace + ".json";
const target = {namespace, url, file:""};
export default async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  if(req.method!=="POST" || req.headers.origin!=="https://"+process.env.VERCEL_URL ||
     req.headers["x-check"]!==namespace || Reflect.get(process.env,"READER_CATALOG_READS")!=="false" ||
     process.env.READER_BLOB_STORE_ID!=="store_yIZLTpZiffAeiNZF" ||
     process.env.VERCEL_PROJECT_ID!=="prj_tMNNoYzaHsU6KUBDwAZMftrRrHFm" ||
     process.env.BLOB_READ_WRITE_TOKEN || process.env.READER_CATALOG_TOKEN ||
     Date.now()>DEADLINE_MS) return res.status(403).end();

  const {op,tag}=req.body;
  const start=performance.now();
  function end(value){
    const result={op,instance,region:process.env.VERCEL_REGION,ms:Math.round(performance.now()-start),value};
    return res.json(result);
  }
  try {
    const auth=catalogOidc(url);
    if(op==="identity") return end("ready");
    if(op==="init"){await initializeObject(target);return end("created")}
    if(op==="denied"){
      for(const headers of [{},{authorization:"Bearer invalid-synthetic"}]){
        const r=await fetch(url+"?cache=0",{headers,redirect:"error",cache:"no-store"});
        await r.body?.cancel();
        assert([401,403,404].includes(r.status));
      }
      return end("denied");
    }
    if(op==="remove"){
      await del(url,auth);
      return end("deleted");
    }
    if(op==="missing"){
      assert.equal(await get(url,{...auth,access:"private",useCache:false}),null);
      return end("absent");
    }
    if(["recover","persistent","checkRemoved","direct"].includes(op)){
      const test={url:url+"?cache=0",count:0,fail:op==="persistent"?2:op==="direct"?0:1};
      let body;
      try {body=await attempts.run(test,()=>readPrimary(target))}
      catch(e){
        if(op==="persistent" && test.count===2 && e.constructor.name==="TransientRead")return end("fallback");
        throw e;
      }
      const value=JSON.parse(body);
      assert.equal(value.namespace,namespace);
      assert.equal(test.count,test.fail+1);
      assert.equal(value.state,op==="checkRemoved"?"withdrawn":"edited");
      assert.equal(value.cover,op==="checkRemoved"?null:"https://example.invalid/cover");
      return end(value.state);
    }
    if(op==="read"){
      const {body}=await readObject(target);
      const value=JSON.parse(body);
      assert.equal(value.namespace,namespace);
      return end({state:value.state,tag:(await head(url,auth)).etag});
    }
    assert(["original","edited","raceA","raceB","withdrawn","stale"].includes(op));
    assert(typeof tag==="string" && tag.length>0 && tag.length<150);
    try {
      await replaceObject(target,JSON.stringify({namespace,state:op,cover:op==="withdrawn"?null:"https://example.invalid/cover"}),tag);
      return end("written");
    }catch(error){
      if(error instanceof BlobPreconditionFailedError)return end("conflict");
      throw error;
    }
  }catch(error){return end("failure-"+error.constructor.name)}
}
