import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { outpostSchema } from "./schema.js";

/**
 * Drizzle database type for the pg drivers (`drizzle-orm/node-postgres`,
 * `drizzle-orm/postgres-js`, Neon, and the rest). Queries use the dialect
 * builder. The enqueue unique-index path also reads SQLSTATE 23505 and
 * `constraint` or `constraint_name`.
 *
 *   import { drizzle } from "drizzle-orm/node-postgres";
 *   import { outpostSchema } from "@tgoliveira/outpost/drizzle";
 *   const db = drizzle(pool, { schema: outpostSchema });
 */
export type OutpostDb = PgDatabase<PgQueryResultHKT, typeof outpostSchema>;
