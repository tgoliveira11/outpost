import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {prepareHint,readHint} from "../lib/revision-hint.ts";

test("revision hint expires and is bound to a project and a single message",async t=>{
 const id=randomUUID();
 process.env.PROJECT_TEST_ONE_MAC=process.env.PROJECT_TEST_TWO_MAC=randomBytes(32).toString("base64");
 const token=await prepareHint("test-one",id,async()=>7);
 assert.equal(readHint(id,token),7);
 assert.equal(readHint(randomUUID(),token),undefined);
 assert.equal(readHint(id,token.replace("test-one","test-two")),undefined);
 assert.equal(readHint(id,token.replace(".7.",".8.")),undefined);
 assert.equal(await prepareHint("test-one",id,async()=>{throw Error()}),undefined);
 const future=Date.now()+11000;
 t.mock.method(Date,"now",()=>future);
 assert.equal(readHint(id,token),undefined);
});
