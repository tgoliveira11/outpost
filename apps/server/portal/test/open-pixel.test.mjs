import assert from "node:assert/strict";
import {createHash,createHmac,randomBytes} from "node:crypto";
import {registerHooks} from "node:module";
import test from "node:test";
import {makePixel,pixelDigest,pixelPrefix,postforgeProject} from "../lib/open-pixel.ts";

const key=randomBytes(32);
const env="PROJECT_OUTPOST_SHOWCASE_V2_MAC";
const html='<html><body><a href="https://example.invalid/?a=1&amp;b=2">Read</a></BODY></html>';
const tokenOf=out=>out.html.split(pixelPrefix)[1].split('"')[0];

test("one fresh authenticated pixel leaves links and body markup intact",()=>{
  process.env[env]=key.toString("base64");
  const out=makePixel(html);
  const token=tokenOf(out);
  assert.match(token,/^[A-Za-z0-9_-]{86}$/);
  assert.notEqual(tokenOf(makePixel(html)),token);
  assert.equal(out.html.replace(/<img [^>]+>/,""),html);
  assert.match(out.html,/width="1" height="1" alt="" aria-hidden="true"><\/BODY>/);
  assert.equal(pixelDigest(token),createHash("sha256").update(token).digest("hex"));
  assert.equal(pixelDigest(token),out.digest);
  assert.throws(()=>makePixel(out.html));
  assert.throws(()=>makePixel("<body><IMG src='cid:existing'></body>"));
  const link='<a href="'+pixelPrefix+'">Help</a>';
  assert.ok(makePixel("<body>"+link+"</body>").html.includes(link));
  assert.throws(()=>makePixel("<p>fragment</p>"));
});

test("reject noncanonical, modified, wrong-purpose and foreign-key pixels",()=>{
  process.env[env]=key.toString("base64");
  const token=tokenOf(makePixel(html));
  const nonce=Buffer.from(token,"base64url").subarray(0,32);
  const other=createHmac("sha256",key).update("other-purpose").update(nonce).digest();
  for(const invalid of ["",token+"=",token.slice(1),token.slice(0,-1)+"B",
      (token[0]==="a"?"b":"a")+token.slice(1),Buffer.concat([nonce,other]).toString("base64url")])
    assert.equal(pixelDigest(invalid),null);
  process.env[env]=randomBytes(32).toString("base64");
  assert.equal(pixelDigest(token),null);
  for(const invalid of ["",Buffer.alloc(32).toString("base64"),key.toString("base64")+"!",key.subarray(1).toString("base64")]){
    process.env[env]=invalid;
    assert.throws(()=>makePixel(html));
  }
});

test("GET submits only the authenticated digest, including replay, and HEAD never writes",async t=>{
  const stubs={
    "@/lib/projects":'export const hosted=()=>process.env.VERCEL_ENV==="production"',
    "@/lib/secure":`export const calls=[];
      export const controlDb=()=>async (parts,...values)=>{
        calls.push([parts.join("?"),...values]);
        if(calls.length===3)throw Error("unavailable");
      };`
  };
  const hooks=registerHooks({resolve(id,ctx,next){
    if(id==="@/lib/open-pixel")return {url:new URL("../lib/open-pixel.ts",import.meta.url).href,shortCircuit:true};
    if(Object.hasOwn(stubs,id))return {url:"data:text/javascript,"+encodeURIComponent(stubs[id]),shortCircuit:true};
    return next(id,ctx);
  }});
  t.after(()=>hooks.deregister());
  const {calls}=await import("@/lib/secure");
  const {GET,HEAD}=await import("../app/api/open/[token]/route.ts");
  process.env[env]=key.toString("base64");
  process.env.VERCEL_ENV="production";
  const out=makePixel(html),url=pixelPrefix+tokenOf(out),canonical="outpost-server.vercel.app";
  const get=async (path=url,host=canonical,method="GET")=>{
    const response=await GET(new Request(path,{headers:{host},method}));
    assert.equal(response.status,200);
    assert.equal(response.headers.get("content-type"),"image/gif");
    assert.match(response.headers.get("cache-control"),/no-store/);
    const gif=Buffer.from(await response.arrayBuffer());
    assert.equal(gif.length,Number(response.headers.get("content-length")));
    assert.equal(gif.toString("ascii",0,6),"GIF89a");
    assert.equal(gif.readUInt16LE(6),1);
    assert.equal(gif.readUInt16LE(8),1);
    assert.equal(gif[22]&1,1);
    assert.equal(gif.subarray(37).toString("hex"),"02024401003b");
    return gif;
  };
  assert.equal((await HEAD()).body,null);
  const expected=await get(url+"?arg=1");
  await get(url,canonical,"POST");
  await get(url,"other.invalid");
  await get(url.replace(canonical,"other.invalid"));
  await get(url.replace("https:","http:"));
  await get(pixelPrefix+"A".repeat(86));
  process.env.VERCEL_ENV="preview";
  await get();
  process.env.VERCEL_ENV="production";
  assert.equal(calls.length,0);
  for(let i=0;i<3;i++)assert.deepEqual(await get(),expected);
  assert.deepEqual(calls,Array(3).fill(["select project_mail.track_open(?::text)",out.digest]));
  process.env.PROJECT_POSTFORGE_SHOWCASE_MAC=key.toString("base64");
  const fragment="<p>Notice</p><!-- </body> -->";
  assert.ok(makePixel(fragment,postforgeProject).html.startsWith(fragment+"<img "));
  const doc='<body><p title="</body>">Notice</p>';
  assert.ok(makePixel(doc+"</body></html>",postforgeProject).html.startsWith(doc+"<img "));
  const pf=makePixel("<p>Notice</p>",postforgeProject);
  await get(pixelPrefix+"pf."+tokenOf(out));
  await get(pixelPrefix+tokenOf(pf).slice(3));
  assert.equal(calls.length,3);
  assert.deepEqual(await get(pixelPrefix+tokenOf(pf)),expected);
  assert.deepEqual(calls[3],["select project_mail.track_open(?::text,?::text)",postforgeProject,pf.digest]);
});
