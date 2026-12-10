#!/usr/bin/env node
import { realpath } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { isAbsolute } from "node:path";

const PEER_INSTALL = "npm install @modelcontextprotocol/server@2.4.0";

/**
 * @param {string} message
 */
function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

/**
 * The root package stays on Node.js >=18.17.0. This launcher does not.
 * @param {string} [version]
 * @returns {string | null}
 */
export function mcpNodeRequirementError(version = process.versions.node) {
  const major = Number(String(version).replace(/^v/, "").split(".")[0]);
  if (!Number.isInteger(major) || major < 20) {
    return `outpost-agent-mcp requires Node.js 20 or newer (this process is ${version}). The @tgoliveira/outpost package still supports Node.js >=18.17.0.`;
  }
  return null;
}

/**
 * Launch config only. Tool arguments never select this path.
 * @param {string[]} argv
 */
export function readHostModuleArgument(argv) {
  let hostModule;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--host-module") {
      const value = argv[i + 1];
      if (!value || value.startsWith("-")) return { error: "--host-module requires an absolute file path" };
      if (hostModule) return { error: "--host-module was provided more than once" };
      hostModule = value;
      i += 1;
      continue;
    }
    return { error: `unexpected argument: ${token}` };
  }
  if (!hostModule) return { error: "--host-module is required" };
  if (!isAbsolute(hostModule)) return { error: "--host-module must be an absolute path" };
  return { hostModule };
}

/**
 * @param {string} hostModule
 */
export async function loadTrustedHost(hostModule) {
  const resolved = await realpath(hostModule);
  if (!isAbsolute(resolved)) {
    throw new Error("host module did not resolve to an absolute path");
  }
  const loaded = await import(pathToFileURL(resolved).href);
  const factory = loaded.default;
  if (typeof factory !== "function") {
    throw new Error("host module default export must be a function");
  }
  const host = await factory();
  if (
    !host ||
    typeof host.requestAction !== "function" ||
    typeof host.getActionStatus !== "function"
  ) {
    throw new Error("host factory must return requestAction and getActionStatus");
  }
  return host;
}

async function loadMcpRuntime() {
  try {
    const sdk = await import("@modelcontextprotocol/server/stdio");
    const local = await import("./server.mjs");
    if (typeof sdk.serveStdio !== "function" || typeof local.createAgentServer !== "function") {
      throw new Error("outpost-agent-mcp: @modelcontextprotocol/server@2.4.0 does not export serveStdio");
    }
    return { serveStdio: sdk.serveStdio, createAgentServer: local.createAgentServer };
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
    const text = err instanceof Error ? err.message : String(err);
    if (code === "ERR_MODULE_NOT_FOUND" || text.includes("@modelcontextprotocol/server")) {
      const missing = new Error(
        `outpost-agent-mcp requires the optional peer @modelcontextprotocol/server@2.4.0. A normal install of @tgoliveira/outpost does not include it. Install it beside this package: ${PEER_INSTALL}`,
      );
      missing.code = "ERR_MODULE_NOT_FOUND";
      throw missing;
    }
    throw err;
  }
}

/**
 * @param {string[]} argv
 */
export async function main(argv = process.argv.slice(2)) {
  const nodeError = mcpNodeRequirementError();
  if (nodeError) {
    fail(nodeError);
    return;
  }
  const parsed = readHostModuleArgument(argv);
  if (parsed.error) {
    fail(parsed.error);
    return;
  }
  let runtime;
  try {
    runtime = await loadMcpRuntime();
  } catch (err) {
    fail(err instanceof Error ? err.message : "outpost-agent-mcp could not load its optional peer");
    return;
  }
  let host;
  try {
    host = await loadTrustedHost(parsed.hostModule);
  } catch {
    fail("host module could not be loaded");
    return;
  }
  const handle = runtime.serveStdio(() => runtime.createAgentServer(host));
  await new Promise((resolve) => {
    process.stdin.once("end", resolve);
    process.stdin.once("close", resolve);
  });
  await handle.close();
  if (typeof host.close === "function") {
    try {
      await host.close();
    } catch {
      process.stderr.write("host close failed\n");
    }
  }
}

const entry = process.argv[1] ? await realpath(process.argv[1]).catch(() => "") : "";
const self = await realpath(new URL(import.meta.url).pathname).catch(() => "");
if (entry && self && entry === self) {
  await main();
}
