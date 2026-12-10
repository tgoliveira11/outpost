#!/usr/bin/env node
import { realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createOutpost } from "../../../../dist/index.js";
import { FakeEmailProvider, NoopLogger } from "../../../../dist/adapters/index.js";
import {
  DrizzleApiKeyRepository,
  DrizzleAuditRepository,
  DrizzleOutboxRepository,
  DrizzleSuppressionRepository,
  DrizzleWebhookEventRepository,
  createDrizzleAgentScope,
} from "../../../../dist/adapters/drizzle/index.js";
import { loadIdentity, reauthorize } from "./synthetic-catalog.mjs";
import { openSession } from "./synthetic-database.mjs";

/**
 * Local fake transport only. A shared-database host brings its own provider.
 * @param {NodeJS.ProcessEnv} env
 */
export function createWorkerProvider(env) {
  if ((env.OUTPOST_AGENT_PROVIDER ?? "fake") !== "fake") {
    throw new Error("this synthetic worker only registers the local fake transport");
  }
  return new FakeEmailProvider();
}

/**
 * One dispatch pass, or a poll loop when `--loop` is present.
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} [env]
 */
export async function runWorker(argv = process.argv.slice(2), env = process.env) {
  if (argv.some((token) => token !== "--once" && token !== "--loop")) {
    throw new Error("worker accepts only --once or --loop");
  }
  const loop = argv.includes("--loop");
  const session = await openSession(env);
  try {
    const handle = session.db;
    const identity = loadIdentity(env);
    const outpost = createOutpost({
      repositories: {
        outbox: new DrizzleOutboxRepository(handle),
        suppressions: new DrizzleSuppressionRepository(handle),
        audit: new DrizzleAuditRepository(handle),
        apiKeys: new DrizzleApiKeyRepository(handle),
        webhookEvents: new DrizzleWebhookEventRepository(handle),
      },
      providers: [createWorkerProvider(env)],
      recipientHmacKey: identity.hmacKey,
      logger: new NoopLogger(),
      agentActions: {
        repository: createDrizzleAgentScope(handle).actions,
        reauthorize,
      },
    });
    do {
      const report = await outpost.tickSend();
      process.stderr.write(`worker tick claimed=${report.claimed}\n`);
      if (loop) await new Promise((resolve) => setTimeout(resolve, 1000));
    } while (loop);
  } finally {
    await session.close();
  }
}

const entry = process.argv[1] ? await realpath(process.argv[1]).catch(() => "") : "";
const self = await realpath(fileURLToPath(import.meta.url)).catch(() => "");
if (entry && self && entry === self) {
  runWorker().catch((error) => {
    const message = error instanceof Error ? error.message : "worker failed";
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
