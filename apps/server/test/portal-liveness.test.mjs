import assert from "node:assert/strict";
import test from "node:test";
import { GET, POST } from "../portal/app/route.js";

test("portal root answers without any database or storage configuration", async () => {
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.has("x-outpost-storage"), false);
  assert.deepEqual(await response.json(), {
    service: "outpost-server", status: "ok", messaging: "disabled",
  });
});

test("portal root rejects POST without a readiness probe", async () => {
  const response = await POST();
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, HEAD");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.body, null);
});
