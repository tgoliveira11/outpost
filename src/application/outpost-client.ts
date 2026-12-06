import type { CoreDeps } from "./context.js";
import { MigrateSeals, type MigrateSealsInput, type MigrateSealsPage } from "./migrate-seals.js";

/**
 * Application entry for `outpost.migrateSeals`.
 * The public method is mounted on `Outpost` in `src/client/outpost-client.ts`.
 * This file does not construct providers or change `send`.
 */
export function migrateSeals(deps: CoreDeps, input: MigrateSealsInput): Promise<MigrateSealsPage> {
  return new MigrateSeals(deps).execute(input);
}

export type { MigrateSealsInput, MigrateSealsPage };
