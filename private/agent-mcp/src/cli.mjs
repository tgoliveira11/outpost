#!/usr/bin/env node
import { realpath } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { isAbsolute } from "node:path";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createAgentServer } from "./server.mjs";

/**
 * @param {string} message
 */
function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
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

/**
 * @param {string[]} argv
 */
export async function main(argv = process.argv.slice(2)) {
  const parsed = readHostModuleArgument(argv);
  if (parsed.error) {
    fail(parsed.error);
    return;
  }
  let host;
  try {
    host = await loadTrustedHost(parsed.hostModule);
  } catch {
    fail("host module could not be loaded");
    return;
  }
  const handle = serveStdio(() => createAgentServer(host));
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
