import {test} from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {observeFill,observeCode} from "../app/login/autofill.ts";

test("sign-out requires an explicit return to the login form",()=>{
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.match(read("../app/admin/security.tsx"), /callbackUrl:\s*"\/signed-out"/);
  assert.match(read("../lib/secure.ts"), /afterLogoutPath:\s*"\/signed-out"/);
  const page = read("../app/signed-out/page.tsx");
  assert.match(page, /href="\/login"/);
  assert.doesNotMatch(page, /<form|<input|redirect\(/i);
});

test("silent DOM fills submit once, respecting manual interaction and the observation deadline", t=>{
  t.mock.timers.enable({apis:["setInterval","setTimeout"]});
  class Input {value=""}
  const win=new EventTarget();
  Object.assign(globalThis,{window:win,document:{hidden:false},HTMLInputElement:Input,location:{origin:"https://example.invalid"}});
  t.after(()=>{for(const k of ["window","document","HTMLInputElement","location"])delete globalThis[k]});
  let count=0;
  const field=new Input();
  const form={action:"https://example.invalid/login",elements:{namedItem:()=>field},isConnected:true,
    checkValidity:()=>true,requestSubmit:()=>count++};
  for(const name of ["email","password"]){
    field.value="";
    const before=count;
    observeFill(form,name);
    t.mock.timers.tick(500);
    assert.equal(count,before);
    field.value="example";
    win.dispatchEvent(new Event("keydown"));
    t.mock.timers.tick(6000);
    t.mock.timers.tick(500);
    t.mock.timers.tick(500);
    assert.equal(count,before+1);
  }
  for(const action of ["pointerdown","paste","pagehide","submit"]){
    observeFill(form,"password");
    win.dispatchEvent(new Event(action));
    t.mock.timers.tick(500);
  }
  field.value="";
  observeFill(form,"password");
  t.mock.timers.tick(9500);
  field.value="123456";
  t.mock.timers.tick(500);
  observeFill({...form,action:"https://other.invalid/login"},"password");
  t.mock.timers.tick(500);
  assert.equal(count,2);
  field.value="";
  observeFill(form,"email");
  t.mock.timers.tick(6500);
  field.value="late@example.invalid";
  t.mock.timers.tick(2500);
  assert.equal(count,3);
});

test("OTP preserves leading zeros, debounces changes and yields to backup or extension submit",t=>{
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  class Input extends EventTarget {value="001234"}
  Object.assign(globalThis,{window:new EventTarget(),document:{hidden:false},HTMLInputElement:Input,location:{origin:"https://example.invalid"}});
  t.after(()=>{for(const k of ["window","document","HTMLInputElement","location"])delete globalThis[k]});
  const field=new Input(), backup=new EventTarget();
  let count=0;
  const form=Object.assign(new EventTarget(),{action:"https://example.invalid/login",elements:{namedItem:()=>field},isConnected:true,requestSubmit:()=>count++});
  observeCode(form,backup);
  t.mock.timers.tick(199);
  field.value="00123";
  field.dispatchEvent(new Event("input"));
  t.mock.timers.tick(201);
  assert.equal(count,0);
  field.value="001234";
  field.dispatchEvent(new Event("change"));
  t.mock.timers.tick(200);
  assert.equal(count,1);
  observeCode(form,backup);
  form.dispatchEvent(new Event("submit"));
  t.mock.timers.tick(200);
  observeCode(form,backup);
  backup.open=true;
  backup.dispatchEvent(new Event("toggle"));
  t.mock.timers.tick(200);
  assert.equal(count,1);
  backup.open=false;
  field.value="";
  observeCode(form,backup);
  t.mock.timers.tick(300);
  field.value="003456";
  t.mock.timers.tick(150);
  t.mock.timers.tick(200);
  assert.equal(count,2);
});
