import { z } from "zod";

export const disableRequest = z.strictObject({
  grant:z.uuid(), service:z.uuid(), revision:z.uuid(), confirmed:z.literal(true),
  reason:z.enum(["incident","retirement","policy_change"]),
});
export function purpose(grant:string, service:string, revision:string) {
  return ["disable-service",grant,service,revision].join(":");
}
export const dashboard = z.array(z.object({
  grant:z.uuid(), application:z.string(), environment:z.string(), tenant:z.string(), canDisable:z.boolean(),
  summary:z.object({
    routes:z.array(z.string()),tokens:z.string().nullable(),states:z.record(z.string(),z.int()),
    age:z.string().nullable(), failures:z.array(z.uuid()), domains:z.array(z.string()),
  }),
  services:z.array(z.object({service_id:z.uuid(),revision:z.uuid(),enabled:z.boolean(),keys:z.int(),expires_at:z.string()})),
  audit:z.array(z.object({occurred_at:z.string(),service_id:z.uuid(),reason:z.string(),outcome:z.string()})),
}));
