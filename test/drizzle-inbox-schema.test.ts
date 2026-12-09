import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import { DrizzleAgentActionRepository } from "../src/adapters/drizzle/agent-actions.js";
import type { OutpostDb } from "../src/adapters/drizzle/db.js";
import { outpostSchema } from "../src/adapters/drizzle/schema.js";

const migrationsDir = join(process.cwd(), "drizzle");

async function applySql(client: PGlite, fileName: string): Promise<void> {
  const sql = readFileSync(join(migrationsDir, fileName), "utf8");
  for (const statement of sql.split("--> statement-breakpoint")) {
    const trimmed = statement.trim();
    if (trimmed) await client.exec(trimmed);
  }
}

describe("inbox schema from public 0002", () => {
  it("creates the sealed inbox on a clean database and on a 0002 upgrade", async () => {
    const clean = new PGlite();
    const files = readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const file of files) await applySql(clean, file);
    const cleanColumns = await columns(clean);
    expect(cleanColumns.map((column) => column.column_name).sort()).toEqual([
      "action_id",
      "body_sealed",
      "created_at",
      "expires_at",
      "id",
      "recipient_ref",
      "tenant_id",
    ]);
    expect(cleanColumns.find((column) => column.column_name === "body_sealed")?.data_type).toBe("jsonb");
    await clean.close();

    const upgraded = new PGlite();
    for (const file of files.filter((name) => name < "0003")) await applySql(upgraded, file);
    const before = await upgraded.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_name = 'outpost_inbox_messages'",
    );
    expect(before.rows).toEqual([]);
    await applySql(upgraded, files.find((name) => name.startsWith("0003"))!);
    const after = await columns(upgraded);
    expect(after.some((column) => column.column_name === "body")).toBe(false);
    expect(after.find((column) => column.column_name === "body_sealed")?.data_type).toBe("jsonb");
    expect(after.some((column) => column.column_name === "expires_at")).toBe(true);
    await upgraded.close();
  });

  it("fails closed when the inbox table still has the unpublished plaintext column", async () => {
    const client = new PGlite();
    await client.exec(`
      create table outpost_inbox_messages (
        id uuid primary key,
        tenant_id text not null,
        recipient_ref text not null,
        action_id uuid not null,
        body text not null,
        created_at timestamptz not null default now()
      )
    `);
    await client.exec(`
      insert into outpost_inbox_messages (id, tenant_id, recipient_ref, action_id, body)
      values (
        '00000000-0000-4000-8000-000000000010',
        'tenant-1',
        'user-1',
        '00000000-0000-4000-8000-000000000011',
        'synthetic-legacy'
      )
    `);
    const db = drizzle(client, { schema: outpostSchema }) as unknown as OutpostDb;
    const actions = new DrizzleAgentActionRepository(db);
    await expect(actions.listInbox("tenant-1", "user-1")).rejects.toThrow();
    try {
      await actions.listInbox("tenant-1", "user-1");
    } catch (error) {
      expect(String(error)).not.toContain("synthetic-legacy");
    }
    await client.close();
  });
});

async function columns(client: PGlite): Promise<Array<{ column_name: string; data_type: string }>> {
  const result = await client.query<{ column_name: string; data_type: string }>(
    `select column_name, data_type
     from information_schema.columns
     where table_name = 'outpost_inbox_messages'`,
  );
  return result.rows;
}
