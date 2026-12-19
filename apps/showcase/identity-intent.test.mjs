import assert from "node:assert/strict";
import test from "node:test";
import { intent, enqueue } from "./identity-intent.ts";

const to = "editor@example.invalid";
const token = Buffer.alloc(32, 1).toString("base64url");
const account = {status:"active", verified:true};
const prefix = "https://outpost.tgoliveira11.tech/";
const notice = {to, subject:"New sign-in to Outpost", html:"never forward", text:"never forward"};

test("only reviewed notices for the verified publisher", () => {
  for (const [subject, kind] of [
    ["New sign-in to Outpost","sign-in"], ["Your Outpost password was changed","password-changed"],
    ["Two-factor authentication disabled on Outpost","two-factor-disabled"],
    ["Your Outpost email address was changed","email-changed"]
  ]) assert.deepEqual(intent({...notice,subject},to,account),{kind});
  for (const change of [{to:"other@example.invalid"}, {subject:"validation"}, {subject:"Sign in to Outpost"}])
    assert.throws(()=>intent({...notice,...change},to,account));
  for (const record of [undefined,{...account,status:"inactive"},{...account,verified:null}])
    assert.throws(()=>intent(notice,to,record));
});
test("verification and reset preserve only the canonical token", () => {
  for (const [subject,path,kind] of [["Verify your email — Outpost","verify-email","verify"],
      ["Reset your password — Outpost","reset-password","reset"]]) {
    const text = prefix+path+"?token="+token;
    const mail = {to,subject,text:"Hello\n\n"+text+"\n\nThanks"};
    assert.deepEqual(intent(mail,to,account),{kind,token});
    const unverified = {...account,verified:null};
    if (kind === "verify") assert.deepEqual(intent(mail,to,unverified),{kind,token});
    else assert.throws(()=>intent(mail,to,unverified));
    for (const changed of [undefined,text+"#fragment", text+"&other=x", text+"\n"+text,
        text.replace(prefix,"https://other.invalid/"),text.slice(0,-1),text.replace(path,"admin")])
      assert.throws(()=>intent({...mail,text:changed},to,account));
  }
});
test("one fixed Server request per attempt, no forwarding, retry or fallback", async t => {
  let calls = 0;
  const statuses = [202,200,401,503];
  const key = "test-key";
  const mock = t.mock.method(globalThis,"fetch",async ()=>new Response(null,{status:statuses[calls++]}));
  const message = intent(notice,to,account);
  await enqueue(message,key);
  for (let i=1;i<statuses.length;i++) await assert.rejects(enqueue(message,key),/unavailable/);
  assert.equal(calls,statuses.length);
  for (const {arguments:[url, options]} of mock.mock.calls) {
    assert.equal(url,"https://outpost-server.vercel.app/api/showcase-mail");
    assert.equal(options.redirect,"error");
    assert.equal(options.headers.Authorization,"Bearer "+key);
    assert.match(options.headers["Idempotency-Key"],/^[a-f0-9-]{36}$/);
    assert.equal(options.body,JSON.stringify({kind:"sign-in"}));
  }
});
test("same account link deduplicates while other actions retain their own key", async t => {
  const mock=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:202}));
  for(const kind of ["verify","verify","reset"]) await enqueue({kind,token},"test");
  const ids=mock.mock.calls.map(c=>c.arguments[1].headers["Idempotency-Key"]);
  assert.equal(ids[0],ids[1]);
  assert.notEqual(ids[0],ids[2]);
  assert.match(ids[0],/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
});

test("an explicit sender remains available to authorized callers", async t => {
  const mock = t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:202}));
  const from = {name:"Outpost",email:"notice@example.invalid"};
  await enqueue(intent(notice,to,account),"test",from);
  assert.deepEqual(JSON.parse(mock.mock.calls[0].arguments[1].body),{kind:"sign-in",from});
});

test("the publisher adapter leaves From to the Server even when account mail provides one", async t => {
  const {registerHooks} = await import("node:module");
  const stubs = new Map([
    ["server-only", ""],
    ["@tgoliveira/secure-auth/drizzle/schema", "export const users = {}"],
    ["drizzle-orm", "export const eq = () => true"],
    ["@/lib/env", 'export const readAdminEmail = () => "editor@example.invalid"'],
    ["@/db/client", `export const db = {
      select(){return this}, from(){return this}, where(){return this},
      limit(){return [{status:"active",verified:true}]}
    }`],
  ]);
  const hooks = registerHooks({
    resolve(name,context,next) {
      if (stubs.has(name)) return {url:"data:text/javascript,"+encodeURIComponent(stubs.get(name)),shortCircuit:true};
      if (name === "./identity-intent") return next("./identity-intent.ts",context);
      return next(name,context);
    },
  });
  t.after(()=>hooks.deregister());
  const vars = {VERCEL_ENV:"production",EMAIL_PROVIDER:"outpost-server",OUTPOST_SHOWCASE_SEND_KEY:"t".repeat(32)};
  for (const [name,value] of Object.entries(vars)) {
    const previous = process.env[name];
    t.after(()=>{ if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    process.env[name] = value;
  }
  const mock = t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:202}));
  const {createEmailProvider} = await import("./server-mail.ts");
  await createEmailProvider().send({...notice,from:"ignored@example.invalid"});
  assert.equal(mock.mock.calls.length,1);
  assert.deepEqual(JSON.parse(mock.mock.calls[0].arguments[1].body),{kind:"sign-in"});
});

test("project cutover uses the new endpoint once, with stable link identity across M2M rotation", async t=>{
  const vars={OUTPOST_SHOWCASE_MODE:"project",OUTPOST_EVENT_KEY:"e".repeat(43),NEXTAUTH_SECRET:"secret"};
  for(const [key,value] of Object.entries(vars)){
    const previous=process.env[key];
    t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous});
    process.env[key]=value;
  }
  const mock=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:200}));
  for(const id of ["a","b"]) await enqueue({kind:"verify",token},"sa_"+id.repeat(32));
  const [first,second]=mock.mock.calls.map(c=>c.arguments[1]);
  assert.equal(first.headers["Idempotency-Key"],second.headers["Idempotency-Key"]);
  const {createHash}=await import("node:crypto");
  assert.deepEqual(JSON.parse(first.body),{kind:"verify",token,
    tokenDigest:createHash("sha256").update("secret:"+token).digest("hex")});
  mock.mock.mockImplementation(async()=>new Response(null,{status:503}));
  await assert.rejects(enqueue({kind:"sign-in"},"sa_"+"a".repeat(32)));
  delete process.env.OUTPOST_EVENT_KEY;
  await assert.rejects(enqueue({kind:"sign-in"},"sa_"+"a".repeat(32)));
  assert.equal(mock.mock.calls.length,3);
  for(const c of mock.mock.calls)assert.equal(c.arguments[0],"https://outpost-server.vercel.app/api/v1/messages");
});
