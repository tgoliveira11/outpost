import postgres from "postgres";
import {projectSecret} from "./project-envelope.ts";
import {pilotRecipient} from "./pilot.ts";

export function sourceUrl(ns:string) {
 const url=new URL(projectSecret(ns,"SOURCE_URL"));
 if(!["postgresql:","postgres:"].includes(url.protocol)||url.username!=="outpost_check_"+ns.replaceAll("-","_")||
    !url.password||url.pathname!=="/neondb"||!url.hostname.endsWith(".neon.tech"))throw Error("forbidden");
 url.search="";
 return url.href;
}

export async function verifyAccount(ns:string,stream:string,email:string) {
 if(stream!=="account" || process.env.PROJECT_MAIL!=="enabled")throw Error("forbidden");
 const normalized=email.trim().toLowerCase();
 if(!normalized || normalized!==process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase())throw Error("forbidden");
 const mac=pilotRecipient(ns,normalized);
 const db=postgres(sourceUrl(ns),{ssl:"verify-full",prepare:false,max:1,connect_timeout:3,onnotice:()=>{}});
 try {
   const [row]=await db`select outpost_check.allowed(${ns},${normalized}) as allowed`;
   if(row?.allowed!==true)throw Error("forbidden");
   return mac;
 } finally { await db.end({timeout:1}); }
}
