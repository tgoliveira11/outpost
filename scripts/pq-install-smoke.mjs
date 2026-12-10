/**
 * Installs the packed build and checks the public entries.
 *
 * Root exports `createOutpost` and `Outpost`.
 * Adapters export `MlKem768SealEncryptor`, `MlKem768OpenEncryptor`,
 * `AesGcmEncryptor`, and `FakeEmailProvider`.
 * Testing exports `inMemoryRepositories`, `InMemoryOutboxRepository`,
 * and `FakeEmailProvider`.
 *
 * Node 20: legacy round-trips, and `mode: "ml-kem-768"` throws
 * `ml-kem-768 is not available in this runtime` before any row exists.
 * Node 24: the same legacy round-trips, plus native ML-KEM-768 KeyObjects.
 *
 * Allowed majors: 20 and 24. Does not publish. Quality runs this.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ALLOWED_NODE_MAJORS = new Set([20, 24]);
const PACK_ALLOW_PREFIXES = ["dist/", "styles.css", "README.md", "AGENTS.md", "LICENSE"];
const PACK_DENY_SEGMENTS = [".cursor/", ".agents/", "docs/", "src/", "test/", "scripts/"];
const MCP_SHIPPED = [
  "agent-mcp/cli.mjs",
  "agent-mcp/server.mjs",
  "agent-mcp/contract.mjs",
];
const CHILD_FILES = ["pq-smoke-esm.mjs", "pq-smoke-cjs.cjs"];
const ML_KEM_UNAVAILABLE = "ml-kem-768 is not available in this runtime";
const ML_KEM_SUITE = "ml-kem-768-hkdf-sha256-aes-256-gcm";
const FIXTURE = "OUTPOST_PQ_SMOKE_FIXTURE_7f3a";
const OTHER_BODY = "OUTPOST_PQ_SMOKE_OTHER_BODY";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const nodeMajor = Number(process.versions.node.split(".")[0]);

function fail(message) {
  console.error(`pq-install-smoke: ${message}`);
  process.exit(1);
}

function assertRuntime() {
  if (!ALLOWED_NODE_MAJORS.has(nodeMajor)) {
    fail(`Node major ${process.version} is outside the allowlist (20, 24)`);
  }
  const requireMlKem = process.env.OUTPOST_REQUIRE_ML_KEM === "1";
  if (nodeMajor === 20 && requireMlKem) {
    fail("Node 20 refuses OUTPOST_REQUIRE_ML_KEM=1 (no ML-KEM fallback)");
  }
  if (process.env.GITHUB_ACTIONS === "true" && nodeMajor === 24 && !requireMlKem) {
    fail("CI Node 24 must set OUTPOST_REQUIRE_ML_KEM=1");
  }
  if (requireMlKem && nodeMajor !== 24) {
    fail("OUTPOST_REQUIRE_ML_KEM=1 is only valid on Node 24");
  }
}

function packFilePaths(dryRunJson) {
  const entry = Array.isArray(dryRunJson) ? dryRunJson[0] : dryRunJson;
  const files = entry && entry.files;
  if (!Array.isArray(files) || files.length === 0) {
    fail("npm pack --dry-run did not return a file list");
  }
  return files.map((file) => {
    if (typeof file === "string") return file;
    if (file && typeof file.path === "string") return file.path;
    fail("npm pack file entry has no path");
  });
}

function assertPackAllowlist(paths) {
  const normalized = [];
  for (const raw of paths) {
    const path = raw.replace(/^package\//, "");
    normalized.push(path);
    if (path === "package.json" || MCP_SHIPPED.includes(path)) continue;
    if (path.startsWith("private/")) fail(`tarball contains private path ${path}`);
    for (const segment of PACK_DENY_SEGMENTS) {
      if (path === segment.slice(0, -1) || path.includes(segment)) {
        fail(`tarball contains denied path ${path}`);
      }
    }
    const allowed = PACK_ALLOW_PREFIXES.some((prefix) =>
      prefix.endsWith("/") ? path.startsWith(prefix) : path === prefix,
    );
    if (!allowed) fail(`tarball path is not on the allowlist: ${path}`);
  }
  for (const required of MCP_SHIPPED) {
    if (!normalized.includes(required)) fail(`tarball is missing ${required}`);
  }
}

function npm(args, cwd) {
  return execFileSync("npm", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    env: process.env,
  });
}

function writeChildren(installDir) {
  const shared = String.raw`
const FIXTURE = ${JSON.stringify(FIXTURE)};
const OTHER_BODY = ${JSON.stringify(OTHER_BODY)};
const HMAC_KEY = "pq-smoke-hmac-key-16b";
const ML_KEM_UNAVAILABLE = ${JSON.stringify(ML_KEM_UNAVAILABLE)};
const ML_KEM_SUITE = ${JSON.stringify(ML_KEM_SUITE)};

function fail(message) {
  throw new Error(message);
}

function assertFn(value, label) {
  if (typeof value !== "function") fail("missing export " + label);
}

function liveRow(outbox, id) {
  const row = outbox.messages.get(id);
  if (!row) fail("outbox.messages has no row " + id);
  return row;
}

function sealJson(row) {
  return JSON.stringify(row.recipientSealed) + "\n" + JSON.stringify(row.bodySealed);
}

function assertSealsHide(row, label) {
  const stored = sealJson(row);
  if (stored.includes(FIXTURE) || stored.includes(OTHER_BODY)) {
    fail(label + " stored plaintext in recipientSealed or bodySealed");
  }
}

async function roundTrip(createOutpost, inMemoryRepositories, FakeEmailProvider, encryption, label) {
  const repositories = inMemoryRepositories();
  const provider = new FakeEmailProvider();
  const outpost = createOutpost({
    repositories,
    providers: [provider],
    recipientHmacKey: HMAC_KEY,
    ...(encryption ? { encryption } : {}),
  });
  const queued = await outpost.send({
    idempotencyKey: "pq-smoke-" + label,
    to: "smoke@example.com",
    subject: "smoke-" + label,
    html: FIXTURE,
  });
  if (typeof queued.id !== "string" || queued.id.length === 0) fail("send() did not return id");
  const row = liveRow(repositories.outbox, queued.id);
  assertSealsHide(row, label);
  if (label === "default-none" || label === "mode-none") {
    if (row.bodySealed.alg !== "plain" || row.recipientSealed.alg !== "plain") {
      fail(label + " alg is not plain");
    }
  }
  await outpost.tickSend();
  const hit = provider.sent.find((record) => record.message.id === queued.id);
  if (!hit) fail(label + " FakeEmailProvider.sent has no record for the message id");
  if (hit.message.body.html !== FIXTURE) fail(label + " provider html is not the fixture");
  if (hit.message.subject !== "smoke-" + label) fail(label + " provider subject mismatch");
}

async function legacyModes(createOutpost, inMemoryRepositories, FakeEmailProvider, generateKeyPairSync) {
  await roundTrip(createOutpost, inMemoryRepositories, FakeEmailProvider, undefined, "default-none");
  await roundTrip(createOutpost, inMemoryRepositories, FakeEmailProvider, { mode: "none" }, "mode-none");
  const key = Buffer.alloc(32, 7).toString("base64");
  await roundTrip(
    createOutpost,
    inMemoryRepositories,
    FakeEmailProvider,
    { mode: "symmetric", key },
    "symmetric",
  );
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  await roundTrip(
    createOutpost,
    inMemoryRepositories,
    FakeEmailProvider,
    { mode: "asymmetric", publicKey: pair.publicKey, privateKey: pair.privateKey },
    "asymmetric",
  );
}

function rejectMlKemOnNode20(createOutpost, inMemoryRepositories, FakeEmailProvider) {
  const repositories = inMemoryRepositories();
  let threw = false;
  try {
    createOutpost({
      repositories,
      providers: [new FakeEmailProvider()],
      recipientHmacKey: HMAC_KEY,
      encryption: {
        mode: "ml-kem-768",
        activeKeyId: "smoke-active",
        encapsulationKey: "not-a-key",
        decapsulationKeys: [{ keyId: "smoke-active", privateKey: "not-a-key" }],
      },
    });
  } catch (err) {
    threw = true;
    if (!err || err.message !== ML_KEM_UNAVAILABLE) {
      fail("Node 20 ml-kem-768 error message mismatch: " + (err && err.message));
    }
  }
  if (!threw) fail("Node 20 createOutpost ml-kem-768 returned a client (fallback)");
  if (repositories.outbox.messages.size !== 0) {
    fail("Node 20 ml-kem-768 wrote an outbox row");
  }
}

async function mlKemRoundTrip(createOutpost, inMemoryRepositories, FakeEmailProvider, crypto) {
  if (typeof crypto.encapsulate !== "function" || typeof crypto.decapsulate !== "function") {
    fail(ML_KEM_UNAVAILABLE);
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ml-kem-768");
  if (publicKey.asymmetricKeyType !== "ml-kem-768" || privateKey.asymmetricKeyType !== "ml-kem-768") {
    fail("KeyObject asymmetricKeyType is not ml-kem-768");
  }
  if (publicKey.type !== "public" || privateKey.type !== "private") {
    fail("ML-KEM KeyObject type mismatch");
  }
  const repositories = inMemoryRepositories();
  const provider = new FakeEmailProvider();
  const outpost = createOutpost({
    repositories,
    providers: [provider],
    recipientHmacKey: HMAC_KEY,
    encryption: {
      mode: "ml-kem-768",
      activeKeyId: "smoke-active",
      encapsulationKey: publicKey,
      decapsulationKeys: [{ keyId: "smoke-active", privateKey }],
    },
  });
  const first = await outpost.send({
    idempotencyKey: "pq-smoke-mlkem-a",
    to: "smoke-a@example.com",
    subject: "smoke-mlkem-a",
    html: FIXTURE,
  });
  const second = await outpost.send({
    idempotencyKey: "pq-smoke-mlkem-b",
    to: "smoke-b@example.com",
    subject: "smoke-mlkem-b",
    html: OTHER_BODY,
  });
  const rowA = liveRow(repositories.outbox, first.id);
  const rowB = liveRow(repositories.outbox, second.id);
  assertSealsHide(rowA, "ml-kem-a");
  assertSealsHide(rowB, "ml-kem-b");
  if (rowA.bodySealed.alg !== ML_KEM_SUITE || rowA.recipientSealed.alg !== ML_KEM_SUITE) {
    fail("ml-kem alg is not the suite");
  }
  if (rowA.bodySealed.pqVersion !== 1 || rowA.bodySealed.bound !== true || rowA.bodySealed.keyId !== "smoke-active") {
    fail("ml-kem body seal is missing pqVersion, bound, or active key id");
  }
  rowB.bodySealed = rowA.bodySealed;
  if (liveRow(repositories.outbox, second.id).bodySealed !== rowA.bodySealed) {
    fail("copied bodySealed did not stick on the live row");
  }
  await outpost.tickSend();
  const deliveredA = provider.sent.find((record) => record.message.id === first.id);
  if (!deliveredA) fail("ml-kem provider did not accept the bound message");
  if (deliveredA.message.body.html !== FIXTURE) fail("ml-kem provider html is not the fixture");
  if (deliveredA.message.subject !== "smoke-mlkem-a") fail("ml-kem provider subject mismatch");
  if (provider.sent.some((record) => record.message.id === second.id)) {
    fail("copied bodySealed was delivered for the other message id");
  }
}
`;

  const esm = `import { createOutpost, Outpost } from "@tgoliveira/outpost";
import {
  AesGcmEncryptor,
  FakeEmailProvider as AdaptersFakeEmailProvider,
  MlKem768OpenEncryptor,
  MlKem768SealEncryptor,
} from "@tgoliveira/outpost/adapters";
import {
  FakeEmailProvider,
  InMemoryOutboxRepository,
  inMemoryRepositories,
} from "@tgoliveira/outpost/testing";
import { createRequire } from "node:module";
import { generateKeyPairSync } from "node:crypto";

const require = createRequire(import.meta.url);
const rootCjs = require("@tgoliveira/outpost");
const adaptersCjs = require("@tgoliveira/outpost/adapters");
const testingCjs = require("@tgoliveira/outpost/testing");

${shared}

assertFn(createOutpost, "esm createOutpost");
assertFn(Outpost, "esm Outpost");
assertFn(rootCjs.createOutpost, "cjs createOutpost");
assertFn(rootCjs.Outpost, "cjs Outpost");
assertFn(MlKem768SealEncryptor, "esm MlKem768SealEncryptor");
assertFn(MlKem768OpenEncryptor, "esm MlKem768OpenEncryptor");
assertFn(AesGcmEncryptor, "esm AesGcmEncryptor");
assertFn(AdaptersFakeEmailProvider, "esm adapters FakeEmailProvider");
assertFn(adaptersCjs.MlKem768SealEncryptor, "cjs MlKem768SealEncryptor");
assertFn(adaptersCjs.MlKem768OpenEncryptor, "cjs MlKem768OpenEncryptor");
assertFn(adaptersCjs.AesGcmEncryptor, "cjs AesGcmEncryptor");
assertFn(adaptersCjs.FakeEmailProvider, "cjs adapters FakeEmailProvider");
assertFn(inMemoryRepositories, "esm inMemoryRepositories");
assertFn(InMemoryOutboxRepository, "esm InMemoryOutboxRepository");
assertFn(FakeEmailProvider, "esm testing FakeEmailProvider");
assertFn(testingCjs.inMemoryRepositories, "cjs inMemoryRepositories");
assertFn(testingCjs.InMemoryOutboxRepository, "cjs InMemoryOutboxRepository");
assertFn(testingCjs.FakeEmailProvider, "cjs testing FakeEmailProvider");

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor === 20) {
  await legacyModes(createOutpost, inMemoryRepositories, FakeEmailProvider, generateKeyPairSync);
  rejectMlKemOnNode20(createOutpost, inMemoryRepositories, FakeEmailProvider);
} else if (nodeMajor === 24) {
  await legacyModes(createOutpost, inMemoryRepositories, FakeEmailProvider, generateKeyPairSync);
  await mlKemRoundTrip(createOutpost, inMemoryRepositories, FakeEmailProvider, await import("node:crypto"));
} else {
  fail("child Node major is outside the allowlist");
}
console.log("pq-smoke-esm ok");
`;

  const cjs = `const { createOutpost, Outpost } = require("@tgoliveira/outpost");
const {
  AesGcmEncryptor,
  FakeEmailProvider: AdaptersFakeEmailProvider,
  MlKem768OpenEncryptor,
  MlKem768SealEncryptor,
} = require("@tgoliveira/outpost/adapters");
const {
  FakeEmailProvider,
  InMemoryOutboxRepository,
  inMemoryRepositories,
} = require("@tgoliveira/outpost/testing");
const { generateKeyPairSync } = require("node:crypto");

${shared}

assertFn(createOutpost, "cjs createOutpost");
assertFn(Outpost, "cjs Outpost");
assertFn(MlKem768SealEncryptor, "cjs MlKem768SealEncryptor");
assertFn(MlKem768OpenEncryptor, "cjs MlKem768OpenEncryptor");
assertFn(AesGcmEncryptor, "cjs AesGcmEncryptor");
assertFn(AdaptersFakeEmailProvider, "cjs adapters FakeEmailProvider");
assertFn(inMemoryRepositories, "cjs inMemoryRepositories");
assertFn(InMemoryOutboxRepository, "cjs InMemoryOutboxRepository");
assertFn(FakeEmailProvider, "cjs testing FakeEmailProvider");

async function main() {
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor === 20) {
    await legacyModes(createOutpost, inMemoryRepositories, FakeEmailProvider, generateKeyPairSync);
    rejectMlKemOnNode20(createOutpost, inMemoryRepositories, FakeEmailProvider);
  } else if (nodeMajor === 24) {
    await legacyModes(createOutpost, inMemoryRepositories, FakeEmailProvider, generateKeyPairSync);
    await mlKemRoundTrip(createOutpost, inMemoryRepositories, FakeEmailProvider, require("node:crypto"));
  } else {
    fail("child Node major is outside the allowlist");
  }
  console.log("pq-smoke-cjs ok");
}

main();
`;

  writeFileSync(join(installDir, "pq-smoke-esm.mjs"), esm);
  writeFileSync(join(installDir, "pq-smoke-cjs.cjs"), cjs);
}

function runChild(installDir, file) {
  if (!CHILD_FILES.includes(file)) fail(`refusing to run ${file}`);
  const result = spawnSync(process.execPath, [join(installDir, file)], {
    cwd: installDir,
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) fail(`${file} exited ${result.status}`);
}

function assertSdkAbsent(installDir) {
  const sdk = join(installDir, "node_modules", "@modelcontextprotocol", "server");
  if (existsSync(sdk)) fail("optional MCP SDK was installed with the default package");
}

function assertRootExportsWithoutSdk(installDir) {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { createAgentActionFacade, createOutpost } from "@tgoliveira/outpost";
    import { agentActions, inboxMessages } from "@tgoliveira/outpost/drizzle";
    const name = Symbol.for("drizzle:Name");
    if (typeof createOutpost !== "function" || typeof createAgentActionFacade !== "function") {
      throw new Error("root inbox exports missing");
    }
    if (inboxMessages[name] !== "outpost_inbox_messages" || inboxMessages.bodySealed?.name !== "body_sealed") {
      throw new Error("installed inbox table is not the sealed schema");
    }
    if (agentActions[name] !== "outpost_agent_actions") {
      throw new Error("installed agent action table is missing");
    }
    console.log("installed-inbox-exports ok");
  `], {
    cwd: installDir,
    encoding: "utf8",
    env: process.env,
  });
  if (result.status !== 0) {
    fail(`installed inbox exports failed: ${result.stderr || result.stdout}`);
  }
}

function assertMissingPeer(installDir) {
  const bin = join(installDir, "node_modules", ".bin", "outpost-agent-mcp");
  if (!existsSync(bin)) fail("published outpost-agent-mcp bin is missing");
  const result = spawnSync(bin, ["--host-module", "/tmp/outpost-mcp-peer-absent.mjs"], {
    cwd: installDir,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "" },
  });
  if (result.status === 0) fail("CLI exited 0 without the optional peer");
  const text = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  if (!text.includes("optional peer @modelcontextprotocol/server@2.4.0")) {
    fail(`missing-peer message was not explicit: ${text}`);
  }
}

function writeMcpSmoke(installDir) {
  const hostPath = join(installDir, "mcp-smoke-host.mjs");
  writeFileSync(hostPath, `export default async function createHost() {
  return {
    async requestAction() {
      return {
        id: "11111111-1111-4111-8111-111111111111",
        state: "queued",
        channel: "email",
      };
    },
    async getActionStatus() {
      return null;
    },
  };
}
`);
  writeFileSync(join(installDir, "mcp-smoke-client.mjs"), `import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createOutpost } from "@tgoliveira/outpost";

const host = process.argv[2];
const bin = process.argv[3];
if (typeof createOutpost !== "function") throw new Error("root export missing beside the MCP SDK");
if (!host || !bin) throw new Error("mcp smoke args missing");
const transport = new StdioClientTransport({
  command: bin,
  args: ["--host-module", host],
  env: { PATH: process.env.PATH ?? "" },
  stderr: "pipe",
});
transport.stderr?.on("data", () => {});
const client = new Client({ name: "outpost-mcp-install-smoke", version: "0.0.0" });
await client.connect(transport);
try {
  const listed = await client.listTools();
  const names = listed.tools.map((tool) => tool.name).sort();
  if (names.join(",") !== "outpost_action_status,outpost_request_action") {
    throw new Error("unexpected tools: " + names.join(","));
  }
  const requested = await client.callTool({
    name: "outpost_request_action",
    arguments: { action: "send_email", reference: "order-100" },
  });
  if (requested.isError === true) throw new Error("synthetic request failed");
  const block = requested.content?.find((item) => item.type === "text");
  const body = JSON.parse(block?.text ?? "");
  if (body.state !== "queued" || body.channel !== "email") {
    throw new Error("synthetic request body mismatch");
  }
  const missing = await client.callTool({
    name: "outpost_action_status",
    arguments: { id: "33333333-3333-4333-8333-333333333333" },
  });
  const missingBlock = missing.content?.find((item) => item.type === "text");
  if (JSON.parse(missingBlock?.text ?? "").result !== "not_found") {
    throw new Error("synthetic status was not not_found");
  }
} finally {
  await client.close();
}
console.log("mcp-install-smoke ok");
`);
  return hostPath;
}

function assertInstalledMcp(installDir) {
  npm([
    "install",
    "--ignore-scripts",
    "--no-fund",
    "--no-audit",
    "--save",
    "@modelcontextprotocol/server@2.4.0",
    "@modelcontextprotocol/client@2.4.0",
  ], installDir);
  const hostPath = writeMcpSmoke(installDir);
  const bin = join(installDir, "node_modules", ".bin", "outpost-agent-mcp");
  const result = spawnSync(process.execPath, [
    join(installDir, "mcp-smoke-client.mjs"),
    hostPath,
    bin,
  ], {
    cwd: installDir,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "" },
  });
  if (result.status !== 0) {
    fail(`installed MCP handshake failed: ${result.stderr || result.stdout}`);
  }
  if (!String(result.stdout).includes("mcp-install-smoke ok")) {
    fail(`installed MCP handshake did not report success: ${result.stdout}`);
  }
}

function main() {
  assertRuntime();
  if (!existsSync(join(repoRoot, "package.json"))) fail("repo package.json not found");

  const dryText = npm(["pack", "--dry-run", "--ignore-scripts", "--json"], repoRoot);
  const jsonStart = dryText.indexOf("[");
  if (jsonStart < 0) fail("npm pack --json output had no array");
  assertPackAllowlist(packFilePaths(JSON.parse(dryText.slice(jsonStart))));

  const packDir = mkdtempSync(join(tmpdir(), "outpost-pq-pack-"));
  const installDir = mkdtempSync(join(tmpdir(), "outpost-pq-install-"));
  try {
    npm(["pack", "--ignore-scripts", "--pack-destination", packDir], repoRoot);
    const listed = execFileSync("node", [
      "-e",
      "const fs=require('fs'); const p=process.argv[1]; const names=fs.readdirSync(p).filter(n=>n.endsWith('.tgz')); if(names.length!==1) process.exit(2); process.stdout.write(names[0]);",
      packDir,
    ], { encoding: "utf8" });
    const tarball = join(packDir, listed.trim());
    writeFileSync(join(installDir, "package.json"), JSON.stringify({
      name: "outpost-pq-install-smoke",
      private: true,
      type: "module",
    }));
    npm(["install", "--ignore-scripts", "--no-fund", "--no-audit", "--save", tarball], installDir);
    writeChildren(installDir);
    runChild(installDir, "pq-smoke-esm.mjs");
    runChild(installDir, "pq-smoke-cjs.cjs");
    assertSdkAbsent(installDir);
    npm([
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      "--save",
      "drizzle-orm@0.45.2",
    ], installDir);
    assertSdkAbsent(installDir);
    assertRootExportsWithoutSdk(installDir);
    assertMissingPeer(installDir);
    assertInstalledMcp(installDir);
    console.log(`pq-install-smoke ok on Node ${process.version}`);
  } finally {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
  }
}

main();
