import { AsyncLocalStorage } from "node:async_hooks";
import type { parseSnapshot } from "./catalog";

type Read = Promise<ReturnType<typeof parseSnapshot>>;
const requests = new AsyncLocalStorage<{ read?: Read; signal?: AbortSignal }>();

// React.cache does not deduplicate route handlers. Share failures as well as
// successes for one response only, never between requests or across writes.
export function discoveryRequest<T>(run: () => Promise<T>, signal?: AbortSignal) {
  if (process.env.READER_CATALOG_RETRY !== "true") return run();
  return requests.run({ signal }, run);
}

export function discoverySnapshot(load: (signal?: AbortSignal) => Read, signal?: AbortSignal) {
  const request = requests.getStore();
  if (signal || !request) return signal ? load(signal) : load();
  request.signal?.throwIfAborted();
  return (request.read ??= load(request.signal));
}
