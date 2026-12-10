/**
 * Synthetic principal-bound host for the stdio protocol test.
 * This is not a database and it does not send.
 * It returns canonical protocol states. It does not translate core names.
 */

const KNOWN_ID = "11111111-1111-4111-8111-111111111111";
const AMBIGUOUS_ID = "44444444-4444-4444-8444-444444444444";
const BROKEN_ID = "22222222-2222-4222-8222-222222222222";

export default async function createSyntheticHost() {
  return {
    async requestAction({ action, reference }) {
      if (action === "explode") {
        throw new Error(`raw host failure reference=${reference} token=secret`);
      }
      if (action === "refuse_action") {
        return {
          state: "refused",
          reason: "policy_refused",
          tenant: "must-not-leak",
          to: "person@example.com",
          subject: "must-not-leak",
          internalNote: "support-ticket-99",
        };
      }
      if (action === "ambiguous_send") {
        return {
          id: AMBIGUOUS_ID,
          state: "acceptance_unknown",
          reason: "acceptance_uncertain",
          channel: "email",
          providerMessageId: "re_secret",
          detail: "smtp transcript",
          legacyState: "sent",
        };
      }
      if (action === "legacy_commit") {
        return {
          id: KNOWN_ID,
          state: "committed",
          channel: "inbox",
          debug: "must-not-leak",
        };
      }
      return {
        id: KNOWN_ID,
        state: "queued",
        channel: action === "post_message" ? "inbox" : "email",
        reason: reference === "held" ? "suppressed" : undefined,
        tenant: "must-not-leak",
        to: "person@example.com",
        subject: "must-not-leak",
        html: "<p>must-not-leak</p>",
        secret: "must-not-leak",
      };
    },
    async getActionStatus({ id }) {
      if (id === BROKEN_ID) {
        throw new Error("database password=secret");
      }
      if (id === AMBIGUOUS_ID) {
        return {
          id: AMBIGUOUS_ID,
          state: "acceptance_unknown",
          channel: "email",
          reason: "free text must not pass",
          lastError: "smtp transcript",
          providerMessageId: "re_secret",
        };
      }
      if (id !== KNOWN_ID) return null;
      return {
        id: KNOWN_ID,
        state: "available",
        channel: "inbox",
        reason: "free text must not pass",
        lastError: "smtp transcript",
        providerMessageId: "re_secret",
      };
    },
    async close() {},
  };
}
