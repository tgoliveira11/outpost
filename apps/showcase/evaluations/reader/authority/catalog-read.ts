import {endpoint,headers,identity} from "./client";
import {createHash} from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { catalogBinding, limit } from "./catalog-store";

type Target = NonNullable<ReturnType<typeof catalogBinding>>;
const temporary = new Set([408, 502, 503, 504]);
const network = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);
type Kind = "catalog" | "settings";

class TransientRead extends Error {}

function scope() {
  return JSON.stringify([
    process.env.APP_BASE_URL,
    process.env.APP_SLUG,
    process.env.NEXTAUTH_URL,
    process.env.PUBLIC_SITE_LANGUAGE,
    process.env.PUBLIC_SITE_LOCALE,
  ]);
}

async function attempt(url: string, token: string, signal: AbortSignal, maxBytes: number) {
  // The SDK get() collapses HTTP errors into strings. Use one uncached GET
  // with an explicit status and no redirects. Do not affect the SDK writer.
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      cache: "no-store",
      redirect: "error",
      headers: headers(token),
      signal,
    });
  } catch (error) {
    const code = (error as { cause?: { code?: string } } | null)?.cause?.code;
    if (error instanceof TypeError && code && network.has(code)) throw new TransientRead();
    throw error;
  }
  signal.throwIfAborted();
  if (
    response.redirected ||
    (response.url && response.url !== url) ||
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get("content-length")) > maxBytes
  ) {
    void response.body?.cancel().catch(() => {});
    if (
      !response.redirected &&
      (!response.url || response.url === url) &&
      temporary.has(response.status) &&
      !response.headers.has("retry-after")
    )
      throw new TransientRead();
    throw Error("Invalid catalog response");
  }
  // Never retry a partial body, a parse failure or a publication decision.
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw Error("Oversized catalog");
      chunks.push(value);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

async function load(
  kind: Kind,
  budget: number,
  target: Target,
  site: string,
  token: string,
  signal: AbortSignal,
) {
  const url =
    kind === "settings" ? target.url.replace("/reader-catalog/", "/reader-settings/") : target.url;
  if (!url.endsWith("/reader-" + kind + "/" + target.namespace + ".json"))
    throw Error("Unexpected reader path");
  const end = performance.now() + budget;
  const validate = () => {
    signal.throwIfAborted();
    const current = catalogBinding();
    if (
      !current ||
      current.namespace !== target.namespace ||
      current.url !== target.url ||
      (kind === "settings" && process.env.READER_EDITORIAL_SETTINGS !== "true") ||
      process.env.READER_CATALOG_READS !== "true" ||
      process.env.READER_CATALOG_RETRY !== "true" ||
      scope() !== site ||
      identity() !== token
    )
      throw Error("Catalog binding changed");
  };
  for (let n = 1; ; n++) {
    validate();
    try {
      const body = await attempt(endpoint(), token, signal, kind === "settings" ? 65536 : limit);
      validate();
      return body;
    } catch (error) {
      if (n !== 1 || !(error instanceof TransientRead) || performance.now() + 100 >= end) throw error;
      if (process.env.READER_CATALOG_METRICS === "true")
        console.info(JSON.stringify({ event: "reader." + kind + ".retry" }));
      await sleep(20, undefined, { signal });
    }
  }
}

// Only group calls queued BEFORE dispatch. Joining a request already on the
// wire can serve a pre-withdrawal result to a later reader.
type Batch = { controller: AbortController; users: number; work: Promise<string> };
const queued = new Map<string, Batch>();

async function readBound(kind: Kind, target: Target, caller?: AbortSignal) {
  const budget = kind === "settings" ? 800 : 1500;
  caller?.throwIfAborted();
  const site = scope();
  const token = identity();
  if (!token || !target.url || target.file) throw Error("Invalid private binding");
  const key = JSON.stringify([kind, target.url, target.namespace, site, createHash('sha256').update(token).digest('hex')]);
  let batch = queued.get(key);
  if (!batch || batch.controller.signal.aborted) {
    const controller = new AbortController();
    const deadline = AbortSignal.timeout(budget);
    const signal = AbortSignal.any([controller.signal, deadline]);
    const work = Promise.resolve().then(() => {
      if (queued.get(key)?.controller === controller) queued.delete(key);
      signal.throwIfAborted();
      return new Promise<string>((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener("abort", stop, { once: true });
        load(kind, budget, target, site, token, signal)
          .then(resolve, reject)
          .finally(() => signal.removeEventListener("abort", stop));
      });
    });
    batch = { controller, users: 0, work };
    queued.set(key, batch);
  }
  const group = batch;
  group.users++;
  return new Promise<string>((resolve, reject) => {
    const cancel = () => {
      if (--group.users === 0) group.controller.abort();
      reject(caller?.reason);
    };
    caller?.addEventListener("abort", cancel, { once: true });
    group.work.then(resolve, reject).finally(() => caller?.removeEventListener("abort", cancel));
  });
}

export function readPrimary(target: Target, caller?: AbortSignal) {
  return readBound("catalog", target, caller);
}
