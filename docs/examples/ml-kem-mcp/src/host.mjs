import { openDatabase, facadeFor } from "./wiring.mjs";

const { db } = openDatabase();

const PROTOCOL_STATE = {
  queued: "queued",
  unavailable: "unavailable",
  refused: "refused",
  accepted: "accepted",
  ambiguous: "acceptance_unknown",
  committed: "available",
  failed: "failed",
};

/**
 * The published projector accepts the stdio names above. It does not
 * translate core names such as committed or ambiguous.
 */
function project(status) {
  if (!status || typeof status.state !== "string") return null;
  const state = PROTOCOL_STATE[status.state];
  if (!state || typeof status.id !== "string") return null;
  const channel = status.channel === "email" || status.channel === "inbox" ? status.channel : null;
  if (!channel) return null;
  return { id: status.id, state, channel };
}

/**
 * Trusted host. This process holds the email encapsulation key and the
 * inbox public key. It does not hold either private key and it does not
 * call the provider.
 */
export default async function createHost() {
  return {
    async requestAction(input) {
      const status = await db.transaction(async (tx) => facadeFor(tx, "seal").requestAction(input));
      return project(status);
    },
    async getActionStatus(input) {
      return project(await facadeFor(db, "seal").getActionStatus(input));
    },
  };
}
