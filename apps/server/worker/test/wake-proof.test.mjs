import {test} from "node:test";
import assert from "node:assert/strict";
import {verifyWake} from "../lib/vault.mjs";

test("wake rejects missing, expired, misdirected and unsigned hints",async()=>{
 Object.assign(process.env,{VERCEL_ENV:"production",SERVER_DEPLOYMENT_ID:"dpl_local"});
 const header="Bearer "+Buffer.from(JSON.stringify({alg:"none"})).toString("base64url")+"."+Buffer.from(JSON.stringify({pad:"x".repeat(64)})).toString("base64url")+".";
 const expires=Date.now()+15000;
 await assert.rejects(verifyWake({expires},undefined));
 await assert.rejects(verifyWake({expires:Date.now()-1},header));
 await assert.rejects(verifyWake({expires,id:"target"},header));
 await assert.rejects(verifyWake({expires},header));
});
