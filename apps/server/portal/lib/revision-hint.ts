import {createHmac,timingSafeEqual} from "node:crypto";
import {projectSecret} from "./project-envelope.ts";

function sign(project:string,id:string,prefix:string){
  const key=Buffer.from(projectSecret(project,"MAC"),"base64");
  try{
    if(key.length!==32||!key.some(Boolean))throw Error("Invalid MAC key");
    return createHmac("sha256",key)
    .update("outpost/revision-hint/v1\0"+id+"\0"+prefix).digest("hex");
  }finally{key.fill(0)}
}

// Only a revision number. Authorization is checked live at opening and confirmation.
export async function prepareHint(project:string,id:string,lookup:()=>Promise<number>){
  try{
    const started=Date.now();
    const revision=await lookup();
    const prefix=[project,revision,started+10000].join(".");
    return prefix+"."+sign(project,id,prefix);
  }catch{return undefined}
}

export function readHint(id:string,hint?:string){
  const match=/^([a-z][a-z0-9-]{2,47})\.([0-9]{1,15})\.([0-9]{13})\.([a-f0-9]{64})$/.exec(hint??"");
  if(!match)return;
  const [,project,revision,expiry,mac]=match;
  if(Number(expiry)<=Date.now()||Number(expiry)>Date.now()+10000)return;
  try{
    const expected=sign(project!,id,[project,revision,expiry].join("."));
    if(timingSafeEqual(Buffer.from(expected),Buffer.from(mac!)))return Number(revision);
  }catch{/* Unknown project. Fall back to the live lookup. */}
}
