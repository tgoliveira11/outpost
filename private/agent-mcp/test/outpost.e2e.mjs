import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { inboxMessages, outbox } from "../../../dist/adapters/drizzle/index.js";
import { syntheticMarkers } from "./fixtures/synthetic-catalog.mjs";
import { openSession } from "./fixtures/synthetic-database.mjs";
import { readTrustedInbox } from "./fixtures/synthetic-app-host.mjs";
import { createWorkerProvider } from "./fixtures/synthetic-worker.mjs";

const cli = new URL("../../../agent-mcp/cli.mjs", import.meta.url).pathname;
const host = new URL("./fixtures/synthetic-app-host.mjs", import.meta.url).pathname;
const worker = new URL("./fixtures/synthetic-worker.mjs", import.meta.url).pathname;
const missingId = "99999999-9999-4999-8999-999999999999";
const syntheticHmac = "synthetic-e2e-hmac-key-01";

describe("synthetic agent outpost database", () => {
  it("enqueues through MCP, dispatches with the fake worker, and reads the inbox", { timeout: 180_000 }, async () => {
    assert.throws(
      () => createWorkerProvider({ OUTPOST_AGENT_PROVIDER: "other" }),
      /local fake transport/,
    );

    const dataDir = await mkdtemp(join(tmpdir(), "outpost-agent-e2e-"));
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sealKey = publicKey.export({ type: "spki", format: "pem" }).toString();
    const openKey = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const baseEnv = {
      PATH: process.env.PATH ?? "",
      OUTPOST_AGENT_DATA_DIR: dataDir,
      OUTPOST_AGENT_HMAC_KEY: syntheticHmac,
      OUTPOST_AGENT_INBOX_SEAL_KEY: sealKey,
    };
    assert.equal("OUTPOST_AGENT_INBOX_OPEN_KEY" in baseEnv, false);
    const previous = {
      dataDir: process.env.OUTPOST_AGENT_DATA_DIR,
      hmac: process.env.OUTPOST_AGENT_HMAC_KEY,
      recipient: process.env.OUTPOST_AGENT_RECIPIENT_REF,
      seal: process.env.OUTPOST_AGENT_INBOX_SEAL_KEY,
      open: process.env.OUTPOST_AGENT_INBOX_OPEN_KEY,
    };
    process.env.OUTPOST_AGENT_DATA_DIR = dataDir;
    process.env.OUTPOST_AGENT_HMAC_KEY = syntheticHmac;
    process.env.OUTPOST_AGENT_INBOX_SEAL_KEY = sealKey;
    process.env.OUTPOST_AGENT_INBOX_OPEN_KEY = openKey;
    try {
      const first = await connect(baseEnv);
      let noticeId = "";
      let emailId = "";
      try {
        const notice = await first.client.callTool({
          name: "outpost_request_action",
          arguments: { action: "post_notice", reference: "ref-welcome" },
        });
        const noticeBody = jsonOf(notice);
        assert.notEqual(notice.isError, true);
        assert.equal(noticeBody.state, "available");
        assert.equal(noticeBody.channel, "inbox");
        assert.match(noticeBody.id, /^[0-9a-f-]{36}$/);
        noticeId = noticeBody.id;
        assert.equal(JSON.stringify(noticeBody).includes(syntheticMarkers.inboxBody), false);
        assert.equal(JSON.stringify(noticeBody).includes("script"), false);

        const email = await first.client.callTool({
          name: "outpost_request_action",
          arguments: { action: "send_receipt", reference: "ref-receipt" },
        });
        const emailBody = jsonOf(email);
        assert.notEqual(email.isError, true);
        assert.deepEqual(
          { state: emailBody.state, channel: emailBody.channel },
          { state: "queued", channel: "email" },
        );
        emailId = emailBody.id;
        assert.equal(JSON.stringify(emailBody).includes(syntheticMarkers.emailAddress), false);
        assert.equal(JSON.stringify(emailBody).includes("<script"), false);

        const unknownAction = await first.client.callTool({
          name: "outpost_request_action",
          arguments: { action: "not_in_catalog", reference: "ref-receipt" },
        });
        const unknownBody = jsonOf(unknownAction);
        assert.equal(unknownBody.state, "refused");
        assert.equal(unknownBody.reason, "policy_refused");
        assert.equal("channel" in unknownBody, false);

        const unknownReference = await first.client.callTool({
          name: "outpost_request_action",
          arguments: { action: "send_receipt", reference: "ref-missing" },
        });
        assert.equal(jsonOf(unknownReference).state, "unavailable");
        assert.equal(jsonOf(unknownReference).reason, "catalog_unavailable");

        const missing = await first.client.callTool({
          name: "outpost_action_status",
          arguments: { id: missingId },
        });
        assert.deepEqual(jsonOf(missing), { result: "not_found" });

        const extra = await first.client.callTool({
          name: "outpost_request_action",
          arguments: {
            action: "send_receipt",
            reference: "ref-receipt",
            to: syntheticMarkers.emailAddress,
          },
        });
        assert.equal(extra.isError, true);
      } finally {
        await first.client.close();
      }

      const storedInbox = await readInbox(baseEnv);
      assert.equal(storedInbox.length, 1);
      assert.equal(storedInbox[0].bodySealed.alg, "hybrid-rsa-aes-256-gcm");
      assert.equal(storedInbox[0].bodySealed.bound, true);
      assert.equal(JSON.stringify(storedInbox[0]).includes(syntheticMarkers.inboxBody), false);
      assert.equal(JSON.stringify(storedInbox[0]).includes(openKey), false);

      const stored = await readOutbox(baseEnv);
      assert.equal(stored.length, 1);
      assert.equal(stored[0].state, "queued");
      const plaintext = Buffer.from(stored[0].bodySealed.ciphertext, "base64").toString("utf8");
      assert.equal(plaintext.includes("<script"), false);
      assert.equal(plaintext.includes("Receipt total"), true);

      const workerResult = await runWorkerProcess(baseEnv);
      assert.equal(workerResult.status, 0);
      assert.match(workerResult.stderr, /worker tick claimed=1/);
      assert.equal(workerResult.stderr.includes(syntheticMarkers.emailAddress), false);
      assert.equal(workerResult.stderr.includes(syntheticMarkers.inboxBody), false);
      assert.equal(workerResult.stderr.includes("PRIVATE KEY"), false);
      assert.equal(workerResult.stderr.includes("<script"), false);

      const sent = await readOutbox(baseEnv);
      assert.equal(sent[0].state, "sent");
      assert.equal(sent[0].provider, "fake");

      const second = await connect(baseEnv);
      try {
        const status = await second.client.callTool({
          name: "outpost_action_status",
          arguments: { id: emailId },
        });
        assert.deepEqual(jsonOf(status), {
          id: emailId,
          state: "accepted",
          channel: "email",
        });
        const noticeStatus = await second.client.callTool({
          name: "outpost_action_status",
          arguments: { id: noticeId },
        });
        assert.equal(jsonOf(noticeStatus).state, "available");
        assert.equal(jsonOf(noticeStatus).channel, "inbox");
      } finally {
        await second.client.close();
      }

      const inbox = await readTrustedInbox();
      assert.equal(inbox.state, "allow");
      assert.equal(inbox.messages.length, 1);
      assert.equal(inbox.messages[0].body, syntheticMarkers.inboxBody);
      assert.equal(JSON.stringify(inbox).includes(syntheticMarkers.emailAddress), false);

      process.env.OUTPOST_AGENT_DATA_DIR = dataDir;
      process.env.OUTPOST_AGENT_HMAC_KEY = syntheticHmac;
      process.env.OUTPOST_AGENT_RECIPIENT_REF = "other-inbox";
      const deniedInbox = await readTrustedInbox();
      assert.deepEqual(deniedInbox, { state: "refused" });
      delete process.env.OUTPOST_AGENT_RECIPIENT_REF;

      const intruder = await connect({
        ...baseEnv,
        OUTPOST_AGENT_PRINCIPAL_ID: "intruder",
      });
      try {
        const refused = await intruder.client.callTool({
          name: "outpost_request_action",
          arguments: { action: "send_receipt", reference: "ref-receipt" },
        });
        const refusedBody = jsonOf(refused);
        assert.equal(refusedBody.state, "refused");
        assert.equal(refusedBody.reason, "policy_refused");
        assert.equal(JSON.stringify(refusedBody).includes(syntheticMarkers.emailAddress), false);
      } finally {
        await intruder.client.close();
      }

      const afterIntruder = await readOutbox(baseEnv);
      assert.equal(afterIntruder.length, 1);
    } finally {
      if (previous.dataDir === undefined) delete process.env.OUTPOST_AGENT_DATA_DIR;
      else process.env.OUTPOST_AGENT_DATA_DIR = previous.dataDir;
      if (previous.hmac === undefined) delete process.env.OUTPOST_AGENT_HMAC_KEY;
      else process.env.OUTPOST_AGENT_HMAC_KEY = previous.hmac;
      if (previous.recipient === undefined) delete process.env.OUTPOST_AGENT_RECIPIENT_REF;
      else process.env.OUTPOST_AGENT_RECIPIENT_REF = previous.recipient;
      if (previous.seal === undefined) delete process.env.OUTPOST_AGENT_INBOX_SEAL_KEY;
      else process.env.OUTPOST_AGENT_INBOX_SEAL_KEY = previous.seal;
      if (previous.open === undefined) delete process.env.OUTPOST_AGENT_INBOX_OPEN_KEY;
      else process.env.OUTPOST_AGENT_INBOX_OPEN_KEY = previous.open;
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

/**
 * @param {NodeJS.ProcessEnv} env
 */
async function connect(env) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, "--host-module", host],
    env,
    stderr: "pipe",
  });
  transport.stderr?.on("data", () => {});
  const client = new Client({ name: "outpost-agent-e2e", version: "0.0.0" });
  await client.connect(transport);
  return { client };
}

/**
 * @param {NodeJS.ProcessEnv} env
 */
function runWorkerProcess(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker, "--once"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("exit", (status) => {
      resolve({ status, stderr });
    });
  });
}

/**
 * @param {NodeJS.ProcessEnv} env
 */
async function readOutbox(env) {
  const session = await openSession(env);
  try {
    return await session.db.select().from(outbox);
  } finally {
    await session.close();
  }
}

/**
 * @param {NodeJS.ProcessEnv} env
 */
async function readInbox(env) {
  const session = await openSession(env);
  try {
    return await session.db.select().from(inboxMessages);
  } finally {
    await session.close();
  }
}

/**
 * @param {{ content?: Array<{ type?: string, text?: string }>, isError?: boolean }} result
 */
function jsonOf(result) {
  const block = result.content?.find((item) => item.type === "text");
  assert.ok(block?.text);
  return JSON.parse(block.text);
}
