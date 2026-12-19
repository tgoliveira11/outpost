import { randomUUID } from "node:crypto";
import { definitions, matches } from "./schema.mjs";

const version = "2026-07-28";
const serverInfo = { name: "outpost-synthetic", version: "0.9.0-dev" };
const scopes = new Map([
  ["outpost_send_message","messages:send"],
  ["outpost_get_message_status","messages:read"],
  ["outpost_list_templates","templates:read"],
  ["outpost_get_template_schema","templates:read"],
  ["outpost_preview_message","templates:preview"],
  ["outpost_request_replay","messages:replay"],
  ["outpost_get_health","metrics:read"],
  ["outpost_get_metrics","metrics:read"],
]);
function permitted(p, name) {
  return Array.isArray(p.scopes) && p.scopes.includes(scopes.get(name))
    && (name !== "outpost_send_message" || p.direct === true)
    && (name !== "outpost_request_replay" || p.dlq === true);
}
function failure(code) {
  return { code, retryable: false, correlationId: randomUUID() };
}
function error(id, code, message, data) {
  return { jsonrpc:"2.0", id, error:{ code, message, data } };
}
const fields = (obj, names) => !!obj && typeof obj === "object" && !Array.isArray(obj)
  && Object.keys(obj).every(key => names.includes(key));

async function dispatch(p, rpc, execute) {
  const { id, method, params } = rpc ?? {};
  if (!fields(rpc,["jsonrpc","id","method","params"]) || rpc.jsonrpc !== "2.0"
      || !(typeof id === "string" || Number.isSafeInteger(id)) || typeof method !== "string")
    return error(null,-32600,"Invalid request");
  const meta = params?._meta;
  const requested = meta?.["io.modelcontextprotocol/protocolVersion"];
  if (requested !== version)
    return error(id,-32022,"Unsupported protocol version",{ requested, supported:[version] });
  const client = meta["io.modelcontextprotocol/clientInfo"];
  const capabilities = meta["io.modelcontextprotocol/clientCapabilities"];
  if (!client?.name || typeof client.name !== "string" || typeof client.version !== "string"
      || !capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)
      || !fields(params,method === "tools/call" ? ["name","arguments","_meta"] : ["_meta"]))
    return error(id,-32602,"Invalid params");
  const complete = result => ({ jsonrpc:"2.0", id, result:{
    resultType:"complete", _meta:{"io.modelcontextprotocol/serverInfo":{...serverInfo}}, ...result,
  }});
  if (method === "server/discover")
    return complete({ supportedVersions:[version], capabilities:{ tools:{} } });
  if (method === "tools/list")
    return complete({ ttlMs:0, cacheScope:"private", tools:definitions.filter(tool => permitted(p,tool.name)) });
  if (method !== "tools/call") return error(id,-32601,"Method not found");
  const tool = definitions.find(t => t.name === params.name);
  if (!tool) return error(id,-32602,"Unknown tool");
  const args = params.arguments === undefined ? {} : params.arguments;
  let output;
  if (!permitted(p,tool.name)) output = failure("forbidden");
  else if (!matches(tool.inputSchema,args)) output = failure("invalid");
  else {
    try {
      output = JSON.parse(JSON.stringify(await execute(p,tool.name,args)));
      if (!matches(tool.outputSchema,output)) output = failure("internal");
    } catch { output = failure("internal"); }
  }
  return complete({ structuredContent:output, content:[{ type:"text", text:JSON.stringify(output) }],
    isError:Object.hasOwn(output,"code") });
}

export function createMcp({ authenticate, execute, endpoint, origins = [] }) {
  const url = endpoint && new URL(endpoint);
  if (url && (url.protocol !== "https:" || url.href !== url.origin + "/mcp"))
    throw new Error("Expected HTTPS /mcp endpoint");
  const allowed = new Set(origins);
  async function identify(context) {
    try { return await authenticate(context); } catch { return null; }
  }
  return {
    async local(rpc) {
      const p = await identify({transport:"local"});
      if (!p) throw new Error("Unauthenticated");
      return dispatch(p,structuredClone(rpc),execute);
    },
    async fetch(request) {
      const reject = status => new Response(null,{status});
      if (!url || request.url !== url.href) return reject(404);
      const get = key => request.headers.get(key);
      const origin = get("origin");
      if (get("host") !== url.host || (origin !== null && !allowed.has(origin))) return reject(403);
      if (request.method !== "POST") return reject(405);
      const authorization = get("authorization");
      const p = /^Bearer [^\s,]+$/.test(authorization ?? "")
        && await identify({transport:"http",authorization,resource:url.href});
      if (!p) return new Response(null,{status:401,headers:{
        "WWW-Authenticate":`Bearer realm="outpost-mcp"`,
      }});
      if (origin === null && p.nonBrowser !== true) return reject(403);
      if (!/^application\/json(?:;|$)/i.test(get("content-type") ?? "")) return reject(415);
      const accept = get("accept")?.split(",").map(x=>x.trim());
      if (!accept?.includes("application/json") || !accept.includes("text/event-stream")) return reject(406);
      let rpc;
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of request.body) {
          size += chunk.length;
          if (size > 100*1024) return reject(413);
          chunks.push(chunk);
        }
        rpc = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
      } catch { return Response.json(error(null,-32700,"Parse error"),{status:400}); }
      if ([...request.headers.keys()].some(name => name.startsWith("mcp-param-"))
        || !rpc?.method || get("mcp-method") !== rpc.method
        || get("mcp-protocol-version") !== rpc.params?._meta?.["io.modelcontextprotocol/protocolVersion"]
        || get("mcp-name") !== (rpc.method === "tools/call" ? rpc.params?.name : null))
        return Response.json(error(null,-32020,"Header mismatch"),{status:400});
      const response = await dispatch(p,rpc,execute);
      return Response.json(response,{status:response.error ? 400 : 200,headers:{"Cache-Control":"no-store"}});
    },
  };
}

// Trusted synthetic host supplies both streams. A failed authentication closes
// the transport without emitting an authentication result to the model.
export async function serveLocal(server, input, output) {
  const { once } = await import("node:events");
  let pending = Buffer.alloc(0);
  for await (const chunk of input) {
    const bytes = Buffer.from(chunk);
    let offset = 0;
    while (offset < bytes.length) {
      const newline = bytes.indexOf(10,offset);
      const end = newline < 0 ? bytes.length : newline;
      if (pending.length + end - offset > 100*1024) throw new Error("Frame too large");
      pending = Buffer.concat([pending,bytes.subarray(offset,end)]);
      offset = end + 1;
      if (newline < 0) break;
      let rpc;
      try { rpc = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(pending)); }
      catch { rpc = undefined; }
      pending = Buffer.alloc(0);
      const response = rpc === undefined ? error(null,-32700,"Parse error") : await server.local(rpc);
      if (!output.write(JSON.stringify(response)+"\n")) await once(output,"drain");
    }
  }
  if (pending.length) throw new Error("Incomplete frame");
}
