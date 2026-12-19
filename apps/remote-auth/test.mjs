import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { host, gate, remoteEmail } from "./dist/adapter.js";
import { createClient } from "../client/dist/index.js";

const mail = {to:"fixture@example.invalid",subject:"Reset",html:"fixture"};
const tls = {protocol:"TLSv1.3",verified:true};
function fixture() {
  let time=0;
  const config=["namespace","sender",randomBytes(32)];
  const now=()=>time;
  const h=host(...config,now);
  const make=(resolve=h.resolve)=>gate(...config,resolve,now);
  const issue=(body=mail,purpose="reset")=>h.issue("local",purpose,60000,body);
  return {h,make,issue,now,advance:ms=>time+=ms};
}
const attempt=revision=>({revision,messageId:randomUUID(),fence:randomUUID(),deadline:30000});

test("SDK retries share an occurrence, concurrent replacement prevents stale dispatch",async()=>{
  const {make,issue,h,now}=fixture();
  const g=make();
  const commands=new Map();
  const client=createClient({origin:"https://fixture.invalid",credential:()=>"sa_"+"x".repeat(32),
    async fetch(_,init) {
      const id=init.headers["Idempotency-Key"];
      const {senderId,expiresAt,...body}=JSON.parse(init.body);
      const intent={occurrence:id,senderId,expiresAt,namespace:"namespace"};
      const revision=await g.admit(intent,body);
      assert.ok(revision);
      const duplicate=commands.has(id);
      if (!duplicate) commands.set(id,attempt(revision));
      return Response.json({messageId:commands.get(id).messageId,correlationId:randomUUID(),
        ...duplicate?{deduplicated:true}:{state:"queued"}},{status:duplicate?200:202});
    }});
  const first=issue();
  const adapter=remoteEmail(client,first,now);
  await Promise.all([adapter.send(mail),adapter.send(mail)]);
  const newer={...mail,html:"replacement"};
  const next=issue(newer);
  await remoteEmail(client,next,now).send(newer);
  assert.equal(commands.size,2);
  assert.equal(h.valid(first.occurrence),false);
  assert.equal(await g.admit(next,mail),null);
  assert.equal(await g.dispatch(first,mail,commands.get(first.occurrence),tls,async()=>{}),"suppressed");
  assert.equal(await g.dispatch(next,newer,commands.get(next.occurrence),tls,async()=>{}),"sent");
});

for (const scenario of ["before","issued","foreign","lease","permit","lost","timeout","during"]) {
  test(scenario,async()=>{
    const {make,issue,h,advance}=fixture();
    const intent=issue();
    const a=attempt(await make().admit(intent,mail));
    let calls=0, consumed;
    const g=make(async(phase,q)=>{
      if (scenario==="timeout") return new Promise(()=>{});
      const result=await h.resolve(phase,q);
      if (phase==="resolve") {
        if (scenario==="issued") h.unlink();
        if (scenario==="lease") advance(30000);
        if (scenario==="permit") advance(5000);
      } else {
        consumed=q;
        if (scenario==="lost") throw new Error();
      }
      return result;
    });
    if (scenario==="before") h.unlink();
    if (scenario==="foreign") a.revision=randomUUID();
    const send=async()=>{calls++;h.unlink();throw new Error();};
    const result=await g.dispatch(intent,mail,a,tls,send);
    assert.equal(result,scenario==="during"?"unknown":["lost","timeout"].includes(scenario)?"held":"suppressed");
    if (consumed) {
      assert.equal(await h.resolve("consume",consumed),null);
      assert.equal(await make().dispatch(intent,mail,{...a,fence:randomUUID()},tls,send),"suppressed");
    }
    if (scenario==="during") assert.equal(h.valid(intent.occurrence),false);
    assert.equal(calls,Number(scenario==="during"));
  });
}

test("OTP latency, TLS and expiry",async t=>{
  const {issue,make,advance,now}=fixture();
  const g=make();
  const start=performance.now();
  const id=issue(mail,"otp");
  const a=attempt(await g.admit(id,mail));
  let calls=0;
  const send=async()=>{calls++;};
  for (const route of [{...tls,verified:false},{...tls,protocol:"TLSv1.1"}])
    assert.equal(await g.dispatch(id,mail,a,route,send),"suppressed");
  assert.equal(await g.dispatch(id,mail,a,tls,send),"sent");
  t.diagnostic("OTP issuance through synthetic acceptance (ms) "+(performance.now()-start).toFixed(3));
  const later=issue(mail,"otp");
  const b=attempt(await g.admit(later,mail));
  advance(60000);
  assert.equal(await g.dispatch(later,mail,b,tls,send),"expired");
  await assert.rejects(remoteEmail({sendMessage:send},later,now).send(mail),/expired/);
  assert.equal(calls,1);
});

test("local recovery while resolver offline",async()=>{
  const {issue,make,h}=fixture();
  const id=issue();
  const offline=make(async()=>{throw new Error();});
  await assert.rejects(offline.admit(id,mail),/unavailable/);
  const codes=new Set([randomUUID()]);
  const [code]=codes;
  if (codes.delete(code)) h.unlink();
  assert.equal(codes.delete(code),false);
  assert.equal(h.valid(id.occurrence),false);
});

import { createServer, connect } from "node:tls";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("loopback mTLS requires a trusted client and rejects downgrade",async t=>{
  const cwd=mkdtempSync(join(tmpdir(),"outpost-tls-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  function identity(name) {
    writeFileSync(join(cwd,"cert.cnf"),`[req]
distinguished_name=dn
prompt=no
x509_extensions=ext
[dn]
CN=${name}
[ext]
subjectAltName=DNS:${name}
basicConstraints=critical,CA:TRUE
`);
    execFileSync("openssl",["req","-new","-x509","-nodes","-newkey","rsa:2048",
      "-keyout","key.pem","-out","cert.pem","-days","1","-config","cert.cnf"],{cwd,stdio:"ignore"});
    return {key:readFileSync(join(cwd,"key.pem")),cert:readFileSync(join(cwd,"cert.pem"))};
  }
  const service=identity("localhost");
  const client=identity("resolver-client");
  let accepted=0;
  const server=createServer({...service,ca:client.cert,minVersion:"TLSv1.3",
    requestCert:true,rejectUnauthorized:true},socket=>{
    socket.on("error",()=>{});
    if (socket.authorized) { accepted++; socket.end(socket.getProtocol()); }
    else socket.destroy();
  });
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  t.after(()=>server.close());
  function probe(credentials,maxVersion) {
    return new Promise(resolve=>{
      const socket=connect({...credentials,host:"127.0.0.1",servername:"localhost",
        port:server.address().port,ca:service.cert,maxVersion,rejectUnauthorized:true});
      let reply="";
      socket.setTimeout(2000,()=>socket.destroy());
      socket.on("data",bytes=>{reply+=bytes;});
      socket.on("error",()=>{});
      socket.on("close",()=>resolve(reply));
    });
  }
  assert.equal(await probe(client,"TLSv1.3"),"TLSv1.3");
  assert.equal(await probe({},"TLSv1.3"),"");
  assert.equal(await probe(client,"TLSv1.2"),"");
  assert.equal(accepted,1);
});
