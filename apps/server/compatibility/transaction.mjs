import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { createOutpost } from "@tgoliveira/outpost";
import { createDrizzleSendScope, outpostSchema } from "@tgoliveira/outpost/drizzle";
import { FakeEmailProvider, inMemoryRepositories } from "@tgoliveira/outpost/testing";

const client = new PGlite();
try {
  const migrations = process.argv[2];
  for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
    await client.exec(readFileSync(join(migrations, file), "utf8"));
  }
  const db = drizzle(client, { schema: outpostSchema });
  const provider = new FakeEmailProvider();
  const outpost = createOutpost({
    repositories: { ...inMemoryRepositories(), ...createDrizzleSendScope(db) },
    providers: [provider],
    recipientHmacKey: randomBytes(32).toString("hex"),
  });
  const input = { idempotencyKey: "order", to: "demo@example.com", subject: "Receipt", text: "Demo" };
  const enqueue = tx => outpost.sendWithin(input, createDrizzleSendScope(tx));
  const abort = new Error("Abort local transaction");
  await assert.rejects(db.transaction(async tx => {
    const { id } = await enqueue(tx);
    const rows = await tx.select().from(outpostSchema.outbox);
    assert.deepEqual(rows.map(row => row.id), [id]);
    throw abort;
  }), error => error === abort);
  assert.deepEqual(await db.select().from(outpostSchema.outbox), []);
  assert.deepEqual(await db.select().from(outpostSchema.auditEvents), []);
  await outpost.tickSend();
  assert.equal(provider.sent.length, 0);
  console.log("sendWithin rollback left no outbox row, audit or send");

  // Prove the worker polls the same database and the key remains reusable.
  const { id } = await db.transaction(enqueue);
  assert.equal(provider.sent.length, 0);
  await outpost.tickSend();
  assert.equal(provider.sent.length, 1);
  assert.equal((await outpost.get(id)).state, "sent");
  console.log("Committed retry dispatched once through the fake provider");
} finally {
  await client.close();
}
