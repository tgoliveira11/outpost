// Only preload in the disposable loopback Next process.
const fs = require("node:fs");
const assert = require("node:assert/strict");
assert.equal(process.env.DATABASE_URL, "postgres:///outpost_showcase");
assert(!process.env.VERCEL);
if(process.env.READER_CATALOG_AUTH==="oidc"){
  assert.equal(process.env.READER_BLOB_STORE_ID,"store_fixture");
  assert.equal(process.env.VERCEL_OIDC_TOKEN,"synthetic-only");
  assert.equal(process.env.READER_CATALOG_TOKEN,undefined);
  if(process.argv.includes("proxy"))throw Error("Unexpected Next argument");
  if(process.env.OP_PROXY_TEST==="true"){
    delete process.env.READER_BLOB_STORE_ID;
    process.env.READER_ATTESTOR_ORIGIN="https://outpost-showcase-attestor-fixture-tgoliveira11.vercel.app";
    process.env.VERCEL_PROJECT_ID="prj_tMNNoYzaHsU6KUBDwAZMftrRrHFm";
  }
  process.env.VERCEL="1";
}else assert.equal(process.env.READER_CATALOG_TOKEN, "synthetic-only");
const { MockAgent, setGlobalDispatcher } = require("node:module").createRequire(
  process.cwd() + "/package.json",
)("undici");
const agent = new MockAgent();
agent.disableNetConnect();
agent.enableNetConnect(/^127[.]0[.]0[.]1:/);
setGlobalDispatcher(agent);
const original = globalThis.fetch;
const expected = process.env.OP_PROXY_TEST==="true" ? process.env.READER_ATTESTOR_ORIGIN+"/api/catalog" :
  "https://fixture.private.blob.vercel-storage.com/reader-catalog/41835706-7191-45d3-9272-47c182829b07.json?cache=0";
globalThis.fetch = async (input, options) => {
  const url = String(input.url ?? input);
  if (new URL(url).hostname === "127.0.0.1") return original(input, options);
  if (url !== expected || options?.method !== "GET") {
    fs.appendFileSync(".attempts", "!");
  }
  if(process.env.OP_PROXY_TEST==="true"){
    assert.equal(options.headers["x-vercel-trusted-oidc-idp-token"],"synthetic-only");
    assert.equal(options.headers["x-showcase-identity"],"synthetic-only");
  }else assert.equal(options.headers.authorization, "Bearer synthetic-only");
  assert.equal(url, expected);
  assert.equal(options.method, "GET");
  const mode = fs.readFileSync(".mode", "utf8");
  const n = fs.statSync(".attempts").size;
  fs.appendFileSync(".attempts", "x");
  const once = mode === "recover" || mode === "withdraw";
  const status =
    mode === "pending" ? 200 : once ? (n ? 200 : 503) : Number(mode);
  const body =
    status !== 200
      ? ""
      : mode === "withdraw" || mode === "pending"
        ? '{"state":"pending"}'
        : fs.readFileSync(".fixture-en", "utf8");
  const response = new Response(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
};
