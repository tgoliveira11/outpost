import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createAgentActionFacade, createOutpost, ProviderError } from "@tgoliveira/outpost";
import { AesGcmEncryptor, FakeEmailProvider } from "@tgoliveira/outpost/adapters";
import { FakeClock, InMemoryAgentActionRepository, inMemoryRepositories } from "@tgoliveira/outpost/testing";

const provider = new FakeEmailProvider();
const outpost = createOutpost({
  repositories: inMemoryRepositories(),
  providers: [provider],
  recipientHmacKey: randomBytes(32).toString("hex"),
});
const key = await outpost.keys.create({ label: "reader", scopes: ["messages:read"] });
const input = { idempotencyKey: "receipt", to: "demo@example.com", subject: "Receipt", text: "Demo" };
await assert.rejects(outpost.auth.resolve(null), { code: "unauthorized" });
assert.equal((await outpost.auth.authorize(key.secret, "messages:read")).keyId, key.id);
await assert.rejects(outpost.auth.authorize(key.secret, "messages:send"), { code: "forbidden" });
await outpost.keys.revoke(key.id);
await assert.rejects(outpost.auth.resolve(key.secret), { code: "unauthorized" });
console.log("Native API key authentication, scope and revocation passed");

const store = new InMemoryAgentActionRepository();
const cipher = new AesGcmEncryptor(randomBytes(32), "fixture");
const facade = createAgentActionFacade(store, {
  principalId: "actor",
  tenantId: "tenant",
  inboxSeal: cipher,
  inboxOpen: cipher,
  retention: { inboxTtlDays: 30 },
  clock: new FakeClock(),
  resolve: async () => ({
    decision: "allow", occurrenceId: "order", channel: "inbox", recipientRef: "user", body: "Demo",
  }),
  authorize: async () => "allow",
  authorizeInbox: async () => "allow",
});
const request = { action: "notify", reference: "receipt" };
const action = await facade.requestAction(request);
assert.equal(action.state, "committed");
assert.equal(action.channel, "inbox");
assert.ok(action.id);
assert.deepEqual(await facade.requestAction(request), action);
assert.equal(store.inbox.size, 1);
console.log("Local inbox action and deduplication passed");

provider.failNext("permanent");
await assert.rejects(provider.send({}), error => {
  assert.equal(error.code, "provider_permanent");
  console.log("Adapter error instanceof root ProviderError", error instanceof ProviderError);
  return true;
});
provider.failNext("permanent");
const { id } = await outpost.send(input);
await outpost.tickSend();
assert.equal((await outpost.get(id)).state, "failed");
console.log("Permanent adapter failure dead-lettered on first tick");
