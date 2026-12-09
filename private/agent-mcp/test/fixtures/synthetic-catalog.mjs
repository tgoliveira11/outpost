/**
 * Synthetic catalog for the end-to-end test. Values stay in this process.
 * The HMAC comes from the environment. This file does not embed one.
 */

export const identityDefaults = Object.freeze({
  tenantId: "local-tenant",
  principalId: "local-agent",
  recipientRef: "local-inbox",
});

const INBOX_BODY = "Synthetic inbox notice for the bound recipient.";
const EMAIL_HTML = "<p>Receipt total</p><script>alert(1)</script>";

const ACTIONS = {
  post_notice: {
    allowPrincipals: ["local-agent"],
    channel: "inbox",
    occurrences: {
      "ref-welcome": {
        occurrenceId: "occ-welcome",
        recipientRef: "local-inbox",
        body: INBOX_BODY,
      },
    },
  },
  send_receipt: {
    allowPrincipals: ["local-agent"],
    channel: "email",
    occurrences: {
      "ref-receipt": {
        occurrenceId: "occ-receipt",
        email: {
          to: "synthetic.recipient@example.com",
          subject: "Synthetic receipt",
          html: EMAIL_HTML,
        },
      },
    },
  },
};

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
export function loadIdentity(env = process.env) {
  const hmacKey = env.OUTPOST_AGENT_HMAC_KEY;
  if (typeof hmacKey !== "string" || hmacKey.length < 16) {
    throw new Error("OUTPOST_AGENT_HMAC_KEY is required");
  }
  return {
    tenantId: env.OUTPOST_AGENT_TENANT_ID || identityDefaults.tenantId,
    principalId: env.OUTPOST_AGENT_PRINCIPAL_ID || identityDefaults.principalId,
    recipientRef: env.OUTPOST_AGENT_RECIPIENT_REF || identityDefaults.recipientRef,
    hmacKey,
  };
}

/**
 * @param {{ principalId: string, tenantId: string, action: string, reference: string }} input
 */
export function resolveAction(input) {
  if (input.tenantId !== identityDefaults.tenantId) return { decision: "refuse" };
  const spec = ACTIONS[input.action];
  if (!spec) return { decision: "refuse" };
  if (!spec.allowPrincipals.includes(input.principalId)) return { decision: "refuse" };
  const occurrence = spec.occurrences[input.reference];
  if (!occurrence) return { decision: "unavailable" };
  if (spec.channel === "inbox") {
    return {
      decision: "allow",
      occurrenceId: occurrence.occurrenceId,
      channel: "inbox",
      recipientRef: occurrence.recipientRef,
      body: occurrence.body,
    };
  }
  return {
    decision: "allow",
    occurrenceId: occurrence.occurrenceId,
    channel: "email",
    email: occurrence.email,
  };
}

/**
 * @param {{ principalId: string, tenantId: string, action: string, reference: string, occurrenceId: string }} input
 */
export function authorizeAction(input) {
  if (input.tenantId !== identityDefaults.tenantId) return "refuse";
  const spec = ACTIONS[input.action];
  if (!spec || !spec.allowPrincipals.includes(input.principalId)) return "refuse";
  const occurrence = spec.occurrences[input.reference];
  if (!occurrence) return "unavailable";
  if (occurrence.occurrenceId !== input.occurrenceId) return "refuse";
  return "allow";
}

/**
 * @param {{ principalId: string, tenantId: string, recipientRef: string }} input
 */
export function authorizeInbox(input) {
  if (input.tenantId !== identityDefaults.tenantId) return "refuse";
  if (!ACTIONS.post_notice.allowPrincipals.includes(input.principalId)) return "refuse";
  if (input.recipientRef !== identityDefaults.recipientRef) return "refuse";
  return "allow";
}

/**
 * @param {{ actorId: string, tenantId: string, action: string, reference: string, occurrenceId: string }} input
 */
export function reauthorize(input) {
  return authorizeAction({
    principalId: input.actorId,
    tenantId: input.tenantId,
    action: input.action,
    reference: input.reference,
    occurrenceId: input.occurrenceId,
  });
}

export const syntheticMarkers = Object.freeze({
  inboxBody: INBOX_BODY,
  emailHtml: EMAIL_HTML,
  emailAddress: "synthetic.recipient@example.com",
});
