import { spawn } from "node:child_process";
import crypto, { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { EMAIL_MARKER, INBOX_RECIPIENT, emailAddress } from "./catalog.mjs";
import { startSmtpSink } from "./smtp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const exampleRoot = path.resolve(here, "..");
const cliPath = path.join(exampleRoot, "node_modules", "@tgoliveira", "outpost", "agent-mcp", "cli.mjs");
const hostPath = path.join(here, "host.mjs");
const workerPath = path.join(here, "worker.mjs");
const readerPath = path.join(here, "reader.mjs");
const SUITE = "ml-kem-768-hkdf-sha256-aes-256-gcm";
const EMAIL_KEY_ID = "example-pq-email";
const INBOX_KEY_ID = "example-pq-inbox";
const INBOX_TTL_DAYS = 20 / 86400;
const EXPECTED_INTEGRITY = "sha512-OsfFs9wPlx74Bb3YA8unJlX8iGuK+3GSOhWPNRC6mcT8kmjcI3TT9EjTGwjFYubaNK1WpGvrNBl+f1T6F1g9Og==";

const hmacKey = randomBytes(32).toString("hex");
const emailPair = generateKeyPairSync("ml-kem-768");
const inboxPair = generateKeyPairSync("ml-kem-768");
const emailPublic = emailPair.publicKey.export({ type: "spki", format: "pem" }).toString();
const emailPrivate = emailPair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const inboxPublic = inboxPair.publicKey.export({ type: "spki", format: "pem" }).toString();
const inboxPrivate = inboxPair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const dbPassword = randomBytes(18).toString("hex");

function nodeSupportsKem() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  return major > 24 || (major === 24 && minor >= 7);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
    server.once("error", reject);
  });
}

function findSqlDir(start) {
  let dir = start;
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, "drizzle", "0003_agent_actions.sql");
    if (existsSync(candidate)) return path.join(dir, "drizzle");
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("drizzle/0003_agent_actions.sql was not found. Run this example from the git checkout. That file is not in the npm tarball.");
}

function baseEnv(extra = {}) {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    DATABASE_URL: process.env.DATABASE_URL,
    OUTPOST_EXAMPLE_HMAC: hmacKey,
    OUTPOST_EXAMPLE_EMAIL_PUBLIC: emailPublic,
    OUTPOST_EXAMPLE_INBOX_PUBLIC: inboxPublic,
    OUTPOST_EXAMPLE_SMTP_PORT: process.env.OUTPOST_EXAMPLE_SMTP_PORT,
    OUTPOST_EXAMPLE_INBOX_TTL_DAYS: String(INBOX_TTL_DAYS),
    ...extra,
  };
}

function parseTool(result) {
  const block = result.content?.find((item) => item.type === "text");
  return JSON.parse(block?.text ?? "null");
}

async function withMcp(env, fn) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cliPath, "--host-module", hostPath],
    env,
    stderr: "pipe",
  });
  const client = new Client({ name: "outpost-ml-kem-example", version: "2.1.0" });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

async function requestAction(env, action, reference) {
  return withMcp(env, async (client) => {
    const result = await client.callTool({ name: "outpost_request_action", arguments: { action, reference } });
    return { isError: result.isError === true, body: parseTool(result) };
  });
}

async function actionStatus(env, id) {
  return withMcp(env, async (client) => {
    const result = await client.callTool({ name: "outpost_action_status", arguments: { id } });
    return { isError: result.isError === true, body: parseTool(result) };
  });
}

function runNode(script, env, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { env, cwd: exampleRoot });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`${path.basename(script)} exited ${code}`));
        return;
      }
      const line = stdout.trim().split("\n").at(-1) ?? "";
      resolve(JSON.parse(line));
    });
  });
}

async function applyMigrations(databaseUrl, sqlDir) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  const files = [
    "0000_nifty_zaran.sql",
    "0001_admin_config_overrides.sql",
    "0002_webhook_event_identity.sql",
    "0003_agent_actions.sql",
  ];
  for (const file of files) {
    const text = readFileSync(path.join(sqlDir, file), "utf8");
    for (const statement of text.split("--> statement-breakpoint")) {
      const sql = statement.trim();
      if (sql) await client.query(sql);
    }
  }
  await client.end();
}

function envelopeSql(prefix, column) {
  return `
    ${column}->>'alg' as "${prefix}Alg",
    (${column}->>'pqVersion')::int as "${prefix}Pq",
    ${column}->>'keyId' as "${prefix}KeyId",
    ${column}->>'bound' as "${prefix}Bound",
    (${column} ? 'wrappedKey') as "${prefix}Wrapped",
    case when ${column} ? 'kemCiphertext'
      then octet_length(decode(${column}->>'kemCiphertext', 'base64')) else 0 end::int as "${prefix}KemBytes",
    position($2 in ${column}::text) > 0 as "${prefix}Marker"`;
}

async function query(databaseUrl, sql, params = []) {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows;
  } finally {
    await client.end();
  }
}

async function outboxSeal(databaseUrl, actionId) {
  const [row] = await query(
    databaseUrl,
    `select o.id::text as id, o.state,
            ${envelopeSql("body", "o.body_sealed")},
            ${envelopeSql("recipient", "o.recipient_sealed")}
     from outpost_agent_actions a
     join outpost_outbox o on o.id = a.message_id
     where a.id = $1`,
    [actionId, EMAIL_MARKER],
  );
  return row ?? null;
}

function sealOk(row, prefix, keyId) {
  return Boolean(
    row &&
      row[`${prefix}Alg`] === SUITE &&
      row[`${prefix}Pq`] === 1 &&
      row[`${prefix}KeyId`] === keyId &&
      row[`${prefix}Bound`] === "true" &&
      row[`${prefix}Wrapped`] === false &&
      row[`${prefix}KemBytes`] === 1088 &&
      row[`${prefix}Marker`] === false,
  );
}

function exactDelivery(deliveries, reference) {
  const address = emailAddress(reference);
  const text = `${EMAIL_MARKER} ${reference}`;
  const html = `<p>${text}</p>`;
  return deliveries.filter((delivery) => {
    const recipient = delivery.recipients.some((item) => item.toLowerCase() === address);
    const decoded = delivery.data.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
    const content = (delivery.data.includes(text) && delivery.data.includes(html)) || (decoded.includes(text) && decoded.includes(html));
    return recipient && content;
  }).length;
}

function sentCount(report) {
  return (report.outcomes ?? []).filter((item) => item.kind === "sent").length;
}

function check(name, ok) {
  if (!ok) throw new Error(`${name} failed`);
}

async function main() {
  if (!nodeSupportsKem() || typeof crypto.encapsulate !== "function" || typeof crypto.decapsulate !== "function") {
    throw new Error("this example needs Node.js 24.7 or newer with crypto.encapsulate and crypto.decapsulate");
  }
  if (emailPublic === inboxPublic) throw new Error("email and inbox keys must differ");
  const installed = JSON.parse(readFileSync(path.join(exampleRoot, "node_modules", "@tgoliveira", "outpost", "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(path.join(exampleRoot, "package-lock.json"), "utf8"));
  const locked = lock.packages["node_modules/@tgoliveira/outpost"];
  if (installed.version !== "2.1.0" || locked?.version !== "2.1.0") throw new Error("install @tgoliveira/outpost@2.1.0");
  if (locked.resolved !== "https://registry.npmjs.org/@tgoliveira/outpost/-/outpost-2.1.0.tgz" || locked.integrity !== EXPECTED_INTEGRITY) {
    throw new Error("the lock does not pin the published 2.1.0 tarball");
  }

  const sqlDir = findSqlDir(exampleRoot);
  const pgPort = await freePort();
  const smtpPort = await freePort();
  const dataDir = mkdtempSync(path.join(tmpdir(), "outpost-ml-kem-"));
  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "example",
    password: dbPassword,
    port: pgPort,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  await postgres.initialise();
  await postgres.start();
  await postgres.createDatabase("outpost_example");
  const databaseUrl = `postgresql://example:${encodeURIComponent(dbPassword)}@127.0.0.1:${pgPort}/outpost_example`;
  process.env.DATABASE_URL = databaseUrl;
  process.env.OUTPOST_EXAMPLE_SMTP_PORT = String(smtpPort);
  await applyMigrations(databaseUrl, sqlDir);
  const sink = await startSmtpSink(smtpPort);
  const env = baseEnv();
  if ("OUTPOST_EXAMPLE_EMAIL_PRIVATE" in env || "OUTPOST_EXAMPLE_INBOX_PRIVATE" in env) {
    throw new Error("the stdio host environment must not hold a private key");
  }

  try {
    const email = await requestAction(env, "send_email", "invoice-1");
    check("email enqueue", !email.isError && email.body?.state === "queued" && email.body?.channel === "email");
    const queued = await outboxSeal(databaseUrl, email.body.id);
    check("queued seals", queued?.state === "queued" && sealOk(queued, "body", EMAIL_KEY_ID) && sealOk(queued, "recipient", EMAIL_KEY_ID));

    const worker = await runNode(workerPath, baseEnv({ OUTPOST_EXAMPLE_EMAIL_PRIVATE: emailPrivate }));
    const status = await actionStatus(env, email.body.id);
    const sent = await outboxSeal(databaseUrl, email.body.id);
    const captured = exactDelivery(sink.deliveries, "invoice-1");
    check(
      "local smtp acceptance",
      status.body?.state === "accepted" &&
        sent?.state === "sent" &&
        captured === 1 &&
        sentCount(worker) === 1 &&
        sealOk(sent, "body", EMAIL_KEY_ID) &&
        sealOk(sent, "recipient", EMAIL_KEY_ID),
    );

    const notice = await requestAction(env, "post_notice", "notice-1");
    check("inbox post", !notice.isError && notice.body?.state === "available" && notice.body?.channel === "inbox");
    const read = await runNode(readerPath, baseEnv({ OUTPOST_EXAMPLE_INBOX_PRIVATE: inboxPrivate }));
    const [stored] = await query(
      databaseUrl,
      `select id::text as id, body_sealed->>'alg' as alg, body_sealed->>'keyId' as "keyId",
              (body_sealed->>'pqVersion')::int as "pqVersion", (body_sealed->>'bound') as bound,
              (body_sealed ? 'wrappedKey') as wrapped,
              octet_length(decode(body_sealed->>'kemCiphertext', 'base64'))::int as "kemBytes",
              position($1 in body_sealed::text) > 0 as marker, expires_at
       from outpost_inbox_messages`,
      [EMAIL_MARKER],
    );
    check(
      "inbox read",
      read.state === "allow" &&
        read.bodies.length === 1 &&
        read.bodies[0] === `${EMAIL_MARKER} notice-1` &&
        stored.alg === SUITE &&
        stored.keyId === INBOX_KEY_ID &&
        stored.pqVersion === 1 &&
        stored.bound === "true" &&
        stored.wrapped === false &&
        stored.kemBytes === 1088 &&
        stored.marker === false,
    );

    const waitMs = Math.max(0, new Date(stored.expires_at).getTime() - Date.now()) + 250;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    const expired = await runNode(readerPath, baseEnv({ OUTPOST_EXAMPLE_INBOX_PRIVATE: inboxPrivate }));
    const [beforeSweep] = await query(
      databaseUrl,
      `select id::text as id, body_sealed->>'alg' as alg,
              octet_length(decode(body_sealed->>'kemCiphertext', 'base64'))::int as "kemBytes"
       from outpost_inbox_messages`,
    );
    check("unread before sweep", expired.count === 0 && beforeSweep.id === stored.id && beforeSweep.alg === SUITE && beforeSweep.kemBytes === 1088);

    const retain = await runNode(workerPath, baseEnv({ OUTPOST_EXAMPLE_EMAIL_PRIVATE: emailPrivate }), ["retain"]);
    const [after] = await query(
      databaseUrl,
      `select i.id::text as id, a.id::text as "actionId", a.inbox_message_id::text as "inboxId",
              i.body_sealed->>'alg' as alg, coalesce(length(i.body_sealed->>'ciphertext'), 0)::int as "ciphertextLen",
              (i.body_sealed ? 'ciphertext') as "hasCiphertext", (i.body_sealed ? 'kemCiphertext') as "hasKem"
       from outpost_inbox_messages i
       join outpost_agent_actions a on a.inbox_message_id = i.id
       where i.id = $1`,
      [stored.id],
    );
    const again = await runNode(workerPath, baseEnv({ OUTPOST_EXAMPLE_EMAIL_PRIVATE: emailPrivate }), ["retain"]);
    const audit = await query(databaseUrl, `select count(*)::int as count from outpost_audit_events where message_id = $1`, [sent.id]);
    check(
      "retention",
      retain.inboxRedacted === 1 &&
        again.inboxRedacted === 0 &&
        retain.auditDeleted === 0 &&
        after.id === stored.id &&
        after.actionId === notice.body.id &&
        after.inboxId === stored.id &&
        after.alg === "redacted" &&
        after.ciphertextLen === 0 &&
        after.hasCiphertext === true &&
        after.hasKem === false &&
        audit[0].count > 0,
    );

    const delivered = await query(databaseUrl, `select count(*)::int as count from outpost_outbox where state = 'delivered'`);
    console.log(JSON.stringify({
      ok: true,
      package: "2.1.0",
      node: process.version,
      openssl: process.versions.openssl,
      suite: SUITE,
      email: { mcp: "accepted", outbox: "sent", delivered: delivered[0].count, kemBytes: 1088, keyId: EMAIL_KEY_ID },
      inbox: { mcp: "available", read: true, redacted: true, secondSweep: 0, keyId: INBOX_KEY_ID },
      smtp: "local acceptance, not delivered",
    }));
  } finally {
    await sink.close().catch(() => {});
    await postgres.stop().catch(() => {});
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "example failed");
  process.exit(1);
});
