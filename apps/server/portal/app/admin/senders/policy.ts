import { address, domain, resolveSender, type SenderPolicy } from "../../../runtime/src/senders.ts";

export function senderUpdate(form:FormData) {
  const name=String(form.get("name")??"").trim();
  const policy:SenderPolicy={
    domains:form.getAll("domain").map(domain),
    custom:form.has("custom"), replies:form.has("replies"),
    defaultFrom:address({email:form.get("email"),...(name?{name}:{})}),
  };
  resolveSender(policy,{});
  // Drizzle installs a pass-through JSONB serializer on the shared postgres.js client.
  // Bind plain text and cast in PostgreSQL so the driver never receives a raw object.
  return JSON.stringify(policy);
}

export const senderErrors = {
  expired:"This form has expired. Reload the page and save within five minutes.",
  invalid:"Select the domain of the default email and check the address and display name.",
  conflict:"The policy changed or the domain is unavailable. Reload and review the authorized domains.",
  database:"The Server could not save the sender policy. Try again or contact the administrator.",
};
