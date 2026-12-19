import {createClient, ClientError} from "./client.js";

export const config = {runtime:"edge"};

export default async function check() {
  // Per-invocation opaque identifier only. No request input, credential or SDK network access.
  const correlationId = crypto.randomUUID();
  const client = createClient({
    origin: "https://outpost-server.vercel.app",
    credential() { throw new Error(); },
  });
  const cancellation = new AbortController();
  cancellation.abort();
  const [missing, cancelled] = await Promise.allSettled([
    client.getMessage(correlationId,{correlationId}),
    client.getMessage(correlationId,{correlationId, signal:cancellation.signal})
  ]);
  const refused = (r,code) => r.status === "rejected" && r.reason instanceof ClientError &&
    r.reason.code === code && !r.reason.outcomeUnknown;
  const passed = refused(missing,"credential") && refused(cancelled,"cancelled");
  const health = await fetch("https://outpost-server.vercel.app/api/health", {
    redirect:"manual",
  }).then(r => r.status).catch(e => e.name);
  return Response.json({passed, health, runtime:typeof EdgeRuntime === "string" ? EdgeRuntime : "unconfirmed"},
    {status:passed && health === 200 ? 200 : 500, headers:{"Cache-Control":"no-store"}});
}
