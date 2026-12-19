import test from "node:test";
import assert from "node:assert/strict";
import {sourceUrl,verifyAccount} from "../lib/account-source.ts";
test("account source is bound to the project, database, owner and account stream",async()=>{
 const key="PROJECT_APP_A_SOURCE_URL";
 const url="postgres://outpost_check_app_a:fixture@db.neon.tech/neondb";
 process.env[key]=url+"?sslmode=disable";
 assert.equal(sourceUrl("app-a"),url);
 for(const wrong of [url.replace("app_a","app_b"),url.replace("neondb","other"),url.replace("neon.tech","neon.tech.invalid")]){
   process.env[key]=wrong;
   assert.throws(()=>sourceUrl("app-a"),/forbidden/);
 }
 process.env.PROJECT_MAIL="enabled";
 process.env.SERVER_ADMIN_EMAIL="owner@example.invalid";
 await assert.rejects(verifyAccount("app-a","account","other@example.invalid"),/forbidden/);
 await assert.rejects(verifyAccount("app-a","incident",process.env.SERVER_ADMIN_EMAIL),/forbidden/);
});
