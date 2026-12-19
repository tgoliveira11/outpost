import test from "node:test";
import assert from "node:assert/strict";
import {verifyPilot,pilotRecipient} from "../lib/pilot.ts";
import {createHmac,randomBytes} from "node:crypto";
test("bind a single template to the owner, project and purpose",()=>{
 const ns="project-a",to="owner@example.invalid",secret=randomBytes(32);
 process.env.SERVER_ADMIN_EMAIL=to;
 process.env.PROJECT_PROJECT_A_MAC=secret.toString("base64");
 const text="This is the authorized production delivery test for "+ns+". No action is required.";
 const input={kind:"raw",to,subject:"Outpost delivery test - "+ns,text,html:"<p>"+text+"</p>"};
 verifyPilot(ns,"account",input);
 assert.equal(pilotRecipient(ns,to),createHmac("sha256",secret).update(JSON.stringify([ns,"recipient",to])).digest("hex"));
 assert.throws(()=>pilotRecipient(ns,"other@example.invalid"));
 for(const patch of [{to:"other@example.invalid"},{from:{}},{replyTo:to},{text:"altered"},{subject:"other"},{html:"altered"}])
  assert.throws(()=>verifyPilot(ns,"account",{...input,...patch}));
 assert.throws(()=>verifyPilot("other","account",input));
 assert.throws(()=>verifyPilot(ns,"incident",input));
});
