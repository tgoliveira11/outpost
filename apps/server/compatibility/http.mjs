import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createOutpost } from "@tgoliveira/outpost";
import { FakeEmailProvider, inMemoryRepositories } from "@tgoliveira/outpost/testing";
import { OutpostRouter } from "@tgoliveira/outpost/next";
const provider = new FakeEmailProvider();
const outpost = createOutpost({
  repositories: inMemoryRepositories(),
  providers: [provider],
  recipientHmacKey: randomBytes(32).toString("hex"),
});
const router = new OutpostRouter(outpost);
const key = await outpost.keys.create({ label: "reader", scopes: ["messages:read"] });
const url = "https://local.invalid/api/outpost/messages";
const headers = { authorization: "Bearer " + key.secret };
const input = { idempotencyKey: "receipt", to: "demo@example.com", subject: "Receipt", text: "Demo" };

const missing = await router.list(new Request(url));
const valid = await router.list(new Request(url, { headers }));
const forbidden = await router.enqueue(new Request(url, {
  method: "POST", headers, body: JSON.stringify(input),
}));
await outpost.keys.revoke(key.id);
const revoked = await router.list(new Request(url, { headers }));
assert.deepEqual({
  missing: missing.status, valid: valid.status, forbidden: forbidden.status, revoked: revoked.status,
}, { missing: 401, valid: 200, forbidden: 403, revoked: 401 });
