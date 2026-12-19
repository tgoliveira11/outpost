export type Sender = {senderId:string;from?:never;replyTo?:never} |
  {senderId?:never;from?:{email:string;name?:string};replyTo?:string};
// Trusted server and Edge runtimes only. Keep this graph independent of Core.
export type Raw = Sender & {
  kind: "raw"; to: string; subject: string; expiresAt: string; scheduledAt?: string;
} & ({ html: string; text?: string } | { text: string; html?: string });
export type Registered = Sender & {
  kind: "template"; to: string; expiresAt: string; scheduledAt?: string;
  template: { id: string; version: number; locale: string; vars: Record<string,string> };
};
export type Options = { signal?: AbortSignal; correlationId?: string };
export type WriteOptions = Options & { idempotencyKey: string };
export type Config = { origin: string; credential: () => string | Promise<string>; fetch?: typeof fetch };
type Identifiers = { messageId: string; correlationId: string };
export type Receipt = Identifiers & ({ state: "queued" } | { deduplicated: true });
const states = ["queued","sending","sent","delivered","bounced","complained","failed","suppressed","expired"] as const;
export type Message = Identifiers & { state: typeof states[number] };
const codes: Record<number, string> = {
  400:"invalid", 401:"unauthenticated", 403:"forbidden", 404:"not_found",
  409:"conflict", 413:"too_large", 422:"unprocessable", 429:"limited", 500:"internal", 503:"unavailable",
};
export class ClientError extends Error {
  constructor(readonly code: string, readonly retryable = false, readonly outcomeUnknown = false,
    readonly status?: number, readonly retryAfterMs?: number) {
    super(code);
    this.name = "ClientError";
  }
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}
function retryDelay(raw: string | null) {
  if (!raw) return undefined;
  const delay = /^\d+$/.test(raw) ? Number(raw)*1000 : Date.parse(raw)-Date.now();
  return Number.isNaN(delay) ? undefined : Math.max(0,delay);
}

// Abort even if an injected supplier or transport ignores its signal.
async function bounded<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  if (signal.aborted) throw new Error();
  let stop!: () => void;
  const cutoff = new Promise<never>((_,reject) => {
    stop = () => reject(new Error());
    signal.addEventListener("abort",stop,{once:true});
  });
  try { return await Promise.race([cutoff,task()]); }
  finally { signal.removeEventListener("abort",stop); }
}

async function success(response: Response, write: boolean, target?: string): Promise<Message | Receipt> {
  if (response.status !== 200 && !(write && response.status === 202)) throw new Error();
  if (response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    throw new Error();
  const reader = response.body?.getReader();
  if (!reader) throw new Error();
  const bytes = new Uint8Array(4096);
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes.set(chunk.value,length);
      length += chunk.value.length;
    }
  } finally { void reader.cancel().catch(() => {}); }
  const data = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,length)));
  const { messageId, correlationId, state, deduplicated } = data;
  if (!uuid(messageId) || !uuid(correlationId) || (target && messageId.toLowerCase() !== target.toLowerCase()) ||
      Object.keys(data).length !== 3) throw new Error();
  if (!write && states.includes(state)) return {messageId, correlationId, state};
  if (write && response.status === 202 && state === "queued") return {messageId, correlationId, state:"queued"};
  if (write && response.status === 200 && deduplicated === true) return {messageId, correlationId, deduplicated:true};
  throw new Error();
}

export function createClient(config: Config) {
  let origin: URL;
  try { origin = new URL(config.origin); }
  catch { throw new ClientError("invalid_origin"); }
  if (typeof document !== "undefined" || origin.protocol !== "https:" ||
      (config.origin !== origin.origin && config.origin !== origin.origin + "/"))
    throw new ClientError("invalid_origin");
  const transport = config.fetch ?? globalThis.fetch.bind(globalThis);
  const credential = config.credential;

  async function invoke(action: "send" | "status" | "replay", options: Options | WriteOptions,
    target?: string, input?: Raw | Registered | string): Promise<Receipt | Message> {
    const end = performance.now()+5000;
    const write = action !== "status";
    const {signal,correlationId} = options;
    const key = "idempotencyKey" in options ? options.idempotencyKey : undefined;
    if (signal?.aborted) throw new ClientError("cancelled");
    if ((action !== "send" && !uuid(target)) || (correlationId !== undefined && !uuid(correlationId)) ||
        (write && (typeof key !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(key))))
      throw new ClientError("invalid");
    let body: string | undefined;
    if (action === "send") {
      try {
        body = typeof input === "string" ? input : JSON.stringify(input);
        const {kind} = JSON.parse(body);
        if (kind !== "raw" && kind !== "template") throw new Error();
      } catch { throw new ClientError("invalid"); }
      if (new TextEncoder().encode(body).length > 96*1024) throw new ClientError("too_large");
    }
    const url = origin.origin + "/v1/messages" + (target ? "/" + target : "") + (action === "replay" ? "/replays" : "");
    let ambiguous = false;
    for (let attempt=0; ; attempt++) {
      if (signal?.aborted) throw new ClientError("cancelled",false,ambiguous);
      const budget = Math.min(1500,end-performance.now());
      if (budget <= 0) throw new ClientError("timeout",true,ambiguous);
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal?.addEventListener("abort",cancel,{once:true});
      const timer = setTimeout(cancel,budget);
      let phase: "credential" | "network" | "decode" = "credential";
      let error: ClientError;
      try {
        const secret = await bounded(controller.signal, async () => credential());
        if (typeof secret !== "string" || !/^sa_[A-Za-z0-9_-]{32}$/.test(secret)) throw new Error();
        const headers: Record<string,string> = {Authorization:"Bearer "+secret, Accept:"application/json"};
        if (write) headers["Idempotency-Key"] = key!;
        if (correlationId) headers["X-Correlation-Id"] = correlationId;
        if (body) headers["Content-Type"] = "application/json";
        phase = "network";
        const response = await bounded(controller.signal, () => transport(url,{
          method: write ? "POST" : "GET", headers, body, signal:controller.signal,
          redirect:"manual", cache:"no-store", credentials:"omit", referrerPolicy:"no-referrer",
        }));
        phase = "decode";
        if (response.redirected || response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
          void response.body?.cancel().catch(() => {});
          throw new ClientError("redirect",false,ambiguous || write);
        }
        if (response.ok) return await bounded(controller.signal, () => success(response,write,target));
        void response.body?.cancel().catch(() => {});
        const status = response.status;
        ambiguous ||= write && (status === 408 || status >= 500);
        error = new ClientError(codes[status] ?? "http", [408,429,502,503,504].includes(status),
          ambiguous,status,retryDelay(response.headers.get("retry-after")));
      } catch (cause) {
        if (cause instanceof ClientError && cause.code === "redirect" && phase === "decode") throw cause;
        ambiguous ||= write && phase !== "credential";
        if (signal?.aborted) throw new ClientError("cancelled",false,ambiguous);
        if (controller.signal.aborted) error = new ClientError("timeout",true,ambiguous);
        else if (phase === "credential") throw new ClientError("credential",false,ambiguous);
        else if (phase === "decode") throw new ClientError("protocol",false,ambiguous);
        else error = new ClientError("network",true,ambiguous);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort",cancel);
      }
      const wait = Math.max(Math.random()*100*2**attempt,error.retryAfterMs ?? 0);
      if (!error.retryable || attempt >= 2 || performance.now()+wait >= end) throw error;
      await new Promise<void>(resolve => {
        function done() { clearTimeout(handle); signal?.removeEventListener("abort",done); resolve(); }
        const handle = setTimeout(done,Math.ceil(wait));
        signal?.addEventListener("abort",done,{once:true});
        if (signal?.aborted) done();
      });
    }
  }
  return Object.freeze({
    sendMessage: (input: Raw | Registered | string, options: WriteOptions) => invoke("send",options,undefined,input) as Promise<Receipt>,
    getMessage: (id: string, options: Options = {}) => invoke("status",options,id) as Promise<Message>,
    requestReplay: (id: string, options: WriteOptions) => invoke("replay",options,id) as Promise<Receipt>,
  });
}
