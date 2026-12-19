import { messageResponse } from "./message-responses.ts";
import type { Keys } from "./commands.ts";
import { boundAdmission, type Intent } from "./bound-admission.ts";
import { secureAuthAuthority } from "./secure-auth.ts";

type Transport = { token: string; source: string; requestId: string; verifiedTLS: boolean };
type Host = {
  keys: Keys; audience: string;
  authority: Parameters<typeof secureAuthAuthority>;
  enabled(): boolean;
};
const present = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;

// Internal command boundary. Only a trusted TLS host supplies transport and prepared content.
export function centralAdmission(host: Host) {
  function enabled() {
    if (host.enabled() !== true || !present(host.audience)) throw new Error("unavailable");
  }
  enabled();
  const authority = secureAuthAuthority(...host.authority);
  async function run<T>(transport: Transport, action: (port: ReturnType<typeof boundAdmission>) => Promise<T>) {
    enabled();
    if (transport.verifiedTLS !== true || !present(transport.token) ||
        !present(transport.source) || !present(transport.requestId)) throw new Error("unauthorized");
    return authority.verify({ token: transport.token, source: transport.source,
      requestId: transport.requestId, audience: host.audience }, async (p, db) => {
      enabled();
      const result = await action(boundAdmission(db, p, host.keys, host.audience));
      enabled();
      return result;
    });
  }
  const status = (t: Transport, sender: string, id: string) => run(t, port => port.status(sender, id));
  const submit = (t: Transport, intent: Intent) => run(t, port => port.submit(intent));
  return {
    flushUsage: authority.flushUsage,
    status, submit,
    statusResponse: (t: Transport, sender: string, id: string, correlation?: string) =>
      messageResponse({ kind: "status", read: () => status(t, sender, id) }, correlation),
    submitResponse: (t: Transport, intent: Intent) =>
      messageResponse({ kind: "write", commit: () => submit(t, intent) }, intent.command.correlation),
  };
}
