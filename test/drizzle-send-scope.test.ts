import { describe, expect, it } from "vitest";
import type { OutpostDb } from "../src/adapters/drizzle/db.js";
import { createDrizzleSendScope } from "../src/adapters/drizzle/send-scope.js";

describe("createDrizzleSendScope", () => {
  it("binds outbox, suppressions, and audit to the caller handle", () => {
    const pool = { role: "pool" };
    const tx = { role: "tx" } as unknown as OutpostDb;
    const scope = createDrizzleSendScope(tx);
    const bound = [scope.outbox, scope.suppressions, scope.audit].map(
      (repo) => (repo as unknown as { db: unknown }).db,
    );
    expect(bound).toEqual([tx, tx, tx]);
    expect(bound).not.toContain(pool);
  });
});
