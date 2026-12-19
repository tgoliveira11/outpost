import { z } from "zod";

export const projectName=z.string().regex(/^[a-z][a-z0-9-]{2,47}$/)
  .refine(value=>!["mlkem","showcase","outpost-showcase"].includes(value));
export const operations=z.enum(["create","bind","domain","settings","canary","release","stop","resume","cutover","rollback"]);
const origin=z.string().trim().max(261).refine(value=>{
  try {
    const url=new URL(value);
    return url.protocol==="https:" && url.hostname.includes(".") && !url.port &&
      (value===url.origin || value===url.origin+"/");
  } catch { return false; }
}).transform(value=>new URL(value).origin);
export const channels=["account","alert","waitlist","incident","emergency"] as const;
export function fields(action:z.infer<typeof operations>,form:FormData) {
  switch(action){
    case "create":return {origin:origin.parse(form.get("origin"))};
    case "domain":return {domain:z.hostname().parse(String(form.get("domain")).trim().toLowerCase())};
    case "settings":return {
      origin:origin.parse(form.get("origin")),
      limit:z.coerce.number().int().min(1).max(10000).parse(form.get("limit")),
      streams:z.array(z.enum(channels)).refine(items=>items.includes("account") && new Set(items).size===items.length).parse(form.getAll("stream"))
    };
    default:return {};
  }
}
