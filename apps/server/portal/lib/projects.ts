import "server-only";
import { z } from "zod";
import { controlDb } from "./secure";

export const showcase = "outpost-showcase";
export const slug = z.string().regex(/^[a-z][a-z0-9-]{2,47}$/);
export const hosted = () => process.env.VERCEL_ENV === "production" &&
  process.env.VERCEL_PROJECT_ID === "prj_0zkKIErG8DPoqUAqwQsy564kKST3";
export const managed = (project:string) => hosted() && slug.safeParse(project).success &&
  (project !== showcase || z.uuid().safeParse(process.env.SHOWCASE_SERVICE_ID).success);

type Owner = {id:string;mfaEnabled:boolean};
export async function owned(owner:Owner) {
  if(!hosted() || !owner.mfaEnabled) throw Error("Unavailable");
  const sql=controlDb();
  const rows=await sql`select project_mail.owned(${owner.id}::uuid) as project`;
  return rows.map(row=>slug.parse(row.project));
}
export async function allowed(owner:Owner,project:string) {
  return owner.mfaEnabled && managed(project) &&
    (project===showcase || (await owned(owner)).includes(project));
}
