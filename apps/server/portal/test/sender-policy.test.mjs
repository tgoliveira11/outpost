import test from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import {drizzle} from "drizzle-orm/postgres-js";
import {senderUpdate} from "../app/admin/senders/policy.ts";

test("sender updates bind JSON text on the shared Drizzle client",async()=>{
  const sql=postgres("postgres://localhost/unused",{prepare:false});
  try {
    drizzle(sql);
    const form=new FormData();
    form.set("domain","outpost.tgoliveira11.tech");
    form.set("email","noreply@outpost.tgoliveira11.tech");
    form.set("name"," Outpost ");
    form.set("replies","on");
    const text=senderUpdate(form);
    const param=sql.json(text);
    const wire=sql.options.serializers[param.type](param.value);
    assert.equal(typeof wire,"string");
    assert.deepEqual(JSON.parse(wire),{domains:["outpost.tgoliveira11.tech"],custom:false,replies:true,
      defaultFrom:{name:"Outpost",email:"noreply@outpost.tgoliveira11.tech"}});
    form.set("domain","mail.tgoliveira11.tech");
    assert.throws(()=>senderUpdate(form),/forbidden/);
    form.append("domain","outpost.tgoliveira11.tech");
    assert.equal(JSON.parse(senderUpdate(form)).domains.length,2);
  } finally {await sql.end()}
});
