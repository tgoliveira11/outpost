import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

test("owner login and management guard the challenge, factor and origin", async t => {
  const origin = "https://owner.invalid";
  let owner = null, mfa = false, calls = 0, marked = false;
  const success = () => { calls++; return Response.json({}); };
  globalThis.portalFixture = {
    config: { app: { baseUrl: origin } },
    owner: required => { assert.equal(required, true); return owner; },
    mark: r => { marked = true; return r; },
    getServices: () => ({ repos: { userRepository: { findById: () => owner } } }),
    routes: {
      passkeysList: { GET: success }, passkeyRegister: { POST: success },
      passkeyById: { DELETE: success },
      passkeyLoginOptions: { POST: async req => Response.json(await req.json()) },
      passkeyLoginVerify: { POST: () => Response.json({requiresTwoFactor:mfa,userId:"one"}) },
      loginVerify2faForm: { POST: () => Response.redirect(origin+"/login/complete",303) }
    }
  };
  const hook = registerHooks({resolve(id,ctx,next){
    if (id === "@/app/api/guard") return {url:new URL("../app/api/guard.ts",import.meta.url).href,shortCircuit:true};
    if (id === "@/lib/secure") return {url:"data:text/javascript,"+encodeURIComponent(
      'export const secureAuth=globalThis.portalFixture,requireOwner=secureAuth.owner,markFactor=secureAuth.mark,invited=email=>email==="owner@example.invalid";'
    ),shortCircuit:true};
    return next(id,ctx);
  }});
  t.after(()=>{hook.deregister(); delete globalThis.portalFixture;});
  const options = await import("../app/api/auth/passkey/login/options/route.ts");
  const verify = await import("../app/api/auth/passkey/login/verify/route.ts");
  const list = await import("../app/api/account/passkeys/route.ts");
  const register = await import("../app/api/account/passkeys/register/route.ts");
  const remove = await import("../app/api/account/passkeys/[id]/route.ts");
  const factor = await import("../app/api/auth/login/verify-2fa-form/route.ts");
  const post = (data,source=origin) => new Request(origin+"/api/account/passkeys/register",{
    method:"POST",headers:{origin:source,"content-type":"application/json"},body:JSON.stringify(data)
  });
  assert.deepEqual(await (await options.POST(post({userId:"other",credentialId:"hint"}))).json(),{});
  assert.equal((await options.POST(post({email:"other@example.invalid"}))).status,400);
  assert.equal((await verify.POST(post({}))).status,403);
  mfa=true;
  assert.equal((await verify.POST(post({}))).status,403);
  const get = new Request(origin+"/api/account/passkeys");
  const del = () => remove.DELETE(new Request(get.url,{method:"DELETE",headers:{origin}}),
    {params:Promise.resolve({id:crypto.randomUUID()})});
  for (owner of [null,{mfaEnabled:false}]) {
    assert.equal((await list.GET(get)).status,403);
    assert.equal((await register.POST(post({}))).status,403);
    assert.equal((await del()).status,403);
  }
  owner={mfaEnabled:true,email:"owner@example.invalid"};
  assert.equal((await verify.POST(post({}))).status,200);
  assert.equal((await register.POST(post({},"https://other.invalid"))).status,403);
  assert.equal(calls,0);
  await list.GET(get); await register.POST(post({})); await del();
  assert.equal(calls,3);
  const form = (body,site="same-origin")=>new Request(origin+"/login/2fa",{
    method:"POST",headers:{origin:"null","sec-fetch-mode":"navigate","sec-fetch-site":site},body:new URLSearchParams(body)
  });
  for (const body of ["","mode=oauth","mode=credentials&mode=oauth"]) {
    assert.equal((await factor.POST(form(body))).status,400);
  }
  assert.equal((await factor.POST(form("mode=credentials","cross-site"))).status,403);
  assert.equal(marked,false);
  assert.equal((await factor.POST(form("mode=credentials"))).status,303);
  assert.equal(marked,true);
});
