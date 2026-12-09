import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { outpostSchema } from "../../../../dist/adapters/drizzle/index.js";

const migrationsDir = fileURLToPath(new URL("../../../../drizzle/", import.meta.url));

/**
 * Temporary PGlite directory for the synthetic end-to-end test.
 * `OUTPOST_AGENT_DATA_DIR` must be absolute. Callers close the session
 * before another process opens the same directory.
 * @param {NodeJS.ProcessEnv} [env]
 */
export async function openSession(env = process.env) {
  const dataDir = env.OUTPOST_AGENT_DATA_DIR;
  if (!dataDir || !isAbsolute(dataDir)) {
    throw new Error("OUTPOST_AGENT_DATA_DIR must be an absolute path");
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite(dataDir);
  if (client.waitReady) await client.waitReady;
  await applyMigrations(client);
  const db = drizzle(client, { schema: outpostSchema });
  return {
    db,
    close: () => client.close(),
  };
}

/**
 * @param {unknown} error
 */
function alreadyApplied(error) {
  const code = sqlState(error) ?? sqlState(causeOf(error));
  return code === "42710" || code === "42P07" || code === "42701";
}

/**
 * @param {unknown} error
 */
function causeOf(error) {
  if (typeof error !== "object" || error === null || !("cause" in error)) return undefined;
  return /** @type {{ cause?: unknown }} */ (error).cause;
}

/**
 * @param {unknown} error
 */
function sqlState(error) {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = /** @type {{ code?: unknown }} */ (error).code;
  return typeof code === "string" ? code : undefined;
}

/**
 * @param {{ exec: (statement: string) => Promise<unknown> }} client
 * @param {string} statement
 */
async function execMigration(client, statement) {
  try {
    await client.exec(statement);
  } catch (error) {
    if (!alreadyApplied(error)) throw error;
  }
}

/**
 * @param {{ exec: (statement: string) => Promise<unknown> }} client
 */
async function applyMigrations(client) {
  const files = (await readdir(migrationsDir)).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = await readFile(join(migrationsDir, file), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (trimmed) await execMigration(client, trimmed);
    }
  }
}
