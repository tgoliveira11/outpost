export const TENANT_ID = "example-tenant";
export const PRINCIPAL_ID = "example-actor";
export const INBOX_RECIPIENT = "reader-1";
export const EMAIL_MARKER = "MLKEM-DEMO";

export function emailAddress(reference) {
  return `demo-${reference}@example.test`;
}

/**
 * Trusted catalog. The model passes only action and reference.
 */
export function resolveAction({ action, reference }) {
  if (action === "send_email") {
    return {
      decision: "allow",
      channel: "email",
      occurrenceId: `example:invoice:${reference}`,
      email: {
        to: emailAddress(reference),
        subject: "Example invoice reminder",
        html: `<p>${EMAIL_MARKER} ${reference}</p>`,
        text: `${EMAIL_MARKER} ${reference}`,
      },
    };
  }
  if (action === "post_notice") {
    return {
      decision: "allow",
      channel: "inbox",
      occurrenceId: `example:notice:${reference}`,
      recipientRef: INBOX_RECIPIENT,
      body: `${EMAIL_MARKER} ${reference}`,
    };
  }
  return { decision: "unavailable" };
}

export function authorizeAction() {
  return "allow";
}

export function authorizeInbox({ recipientRef }) {
  return recipientRef === INBOX_RECIPIENT ? "allow" : "refuse";
}

export function reauthorize() {
  return "allow";
}
