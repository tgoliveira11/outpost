import {createHmac,timingSafeEqual} from "node:crypto";
import {send} from "@vercel/queue";
import type {Schedule} from "./recovery";

export const topic="outpost-recovery-v1";
function sign(id:string){
 const key=process.env.OUTPOST_RECOVERY_MAC;
 if(!key || !/^[a-f0-9]{64}$/.test(key))throw Error("Guard unavailable");
 return createHmac("sha256",Buffer.from(key,"hex")).update(topic+"."+id).digest("hex");
}
export const schedule:Schedule=(id,delaySeconds)=>
 send(topic,{id,proof:sign(id)},{delaySeconds,retentionSeconds:86400});

export function verifiedId(data:unknown,source:string){
 const {id,proof}=(data??{}) as Record<string,unknown>;
 if(source!==topic || typeof id!=="string" || id.length!==36 ||
    typeof proof!=="string" || !/^[a-f0-9]{64}$/.test(proof) ||
    !timingSafeEqual(Buffer.from(proof),Buffer.from(sign(id))))throw Error("Invalid guard");
 return id;
}
