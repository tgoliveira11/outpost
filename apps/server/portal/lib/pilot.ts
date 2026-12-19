import {createHmac} from "node:crypto";
import {projectSecret} from "./project-envelope.ts";

export const pilotMode=()=>process.env.PROJECT_MAIL==="pilot";
export const projectMode=()=>pilotMode() || process.env.PROJECT_MAIL==="enabled";

export function pilotRecipient(project:string,email:string) {
  const secret=Buffer.from(projectSecret(project,"MAC"),"base64");
  try {
    if(secret.length!==32 || !email || email!==process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase()) throw Error("Denied");
    return createHmac("sha256",secret).update(JSON.stringify([project,"recipient",email])).digest("hex");
  } finally { secret.fill(0); }
}

export function verifyPilot(project:string,stream:string,input:Record<string,unknown>) {
  const text="This is the authorized production delivery test for "+project+". No action is required.";
  if(stream!=="account" || typeof input.to!=="string" || !input.to ||
     input.to!==process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase() ||
     input.kind!=="raw" || input.subject!=="Outpost delivery test - "+project ||
     input.text!==text || input.html!=="<p>"+text+"</p>" ||
     input.from!==undefined || input.replyTo!==undefined) throw Error("forbidden");
}
