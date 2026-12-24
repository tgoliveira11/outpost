import {createHash,createHmac,createPublicKey,timingSafeEqual} from "node:crypto";
import {render} from "../runtime/mail/render.mjs";
import {parse, type DefaultTreeAdapterMap} from "parse5";
import {z} from "zod";
import {MlKem768SealEncryptor} from "@tgoliveira/outpost/adapters";
import {messageContext,productionKeyId} from "../runtime/src/seal.mjs";
import {resolveSender,type SenderPolicy} from "../runtime/src/senders.ts";

const deny=():never=>{throw Error("forbidden")};
const clean=z.string().min(1).max(65536).refine(v=>!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v));
const evidence={
 tokenDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
 source:z.strictObject({kind:z.string().regex(/^[a-z_]{2,64}$/).or(z.literal("rpc_incident_v2")),ref:z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)}).optional()
};
export const message=z.strictObject({
 kind:z.literal("raw"),to:z.email().max(254),subject:z.string().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/),
 text:clean.optional(),html:clean.optional(),...evidence,expiresAt:z.iso.datetime(),
 from:z.strictObject({email:z.email(),name:z.string().optional()}).optional(),replyTo:z.email().optional()
}).refine(m=>!!(m.text||m.html));
export const mcpProject="outpost-mcp";
export const mcpSender="mcp@mail.tgoliveira11.tech";
const mcpOrigin="https://outpost.tgoliveira11.tech";
function mcpContent(mail:{to:string;subject:string;text?:string;html?:string;source?:unknown;tokenDigest?:string}) {
 if(!mail.to || mail.to!==process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase() || !mail.subject.trim() || !mail.text?.trim() ||
    mail.html!==undefined || mail.source!==undefined || mail.tokenDigest!==undefined)deny();
 // Avoid links introduced by plain-text auto-linking, redirects and hidden characters.
 for(const part of [mail.subject,mail.text!]){
   if(/[<>@\\\p{Cf}]/u.test(part))deny();
   for(const word of part.normalize("NFKC").split(/\s+/)){
     if(/^https:\/\/outpost\.tgoliveira11\.tech(?:\/[A-Za-z0-9_-]+)*\/?$/.test(word))continue;
     if(/\/\/|[\p{L}\p{N}-][.。｡][\p{L}\p{N}-]|(?:https?|mailto|tel|data|javascript):|[<>@\\]/iu.test(word))deny();
   }
 }
}
export const showcaseProject="outpost-showcase-v2";
const notice=z.strictObject({
 kind:z.enum(["sign-in","email-changed","password-changed","two-factor-disabled","verify","reset"]),
 token:z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/).optional(),
 tokenDigest:evidence.tokenDigest
});

export function projectInput(slug:string,stream:string,data:unknown,client:string|null=null) {
 if(slug===mcpProject){
   if(client!=="mcp" || stream!=="account" || process.env.PROJECT_MAIL!=="enabled")deny();
   const input=message.parse(data);
   if(input.from!==undefined || input.replyTo!==undefined)deny();
   mcpContent(input);
   return input;
 }
 if(client!==null)deny();
 if(slug!==showcaseProject)return message.parse(data);
 if(process.env.PROJECT_MAIL!=="enabled" || stream!=="account")deny();
 const {kind,token,tokenDigest}=notice.parse(data);
 const link=kind==="verify" || kind==="reset";
 if(link!==!!token || link!==!!tokenDigest)deny();
 const to=process.env.SERVER_ADMIN_EMAIL?.trim().toLowerCase();
 const mail=render(link?{kind,token}:{kind});
 return message.parse({kind:"raw",to,...mail,...(link?{tokenDigest}:{}),expiresAt:new Date(Date.now()+300000).toISOString()});
}

export type Config={full_delivery?:boolean;slug:string;key_id:string;revision:number;origins:string[];settings:SenderPolicy;streams:string[]};
const tags=new Set("html head body meta title table tbody thead tfoot tr td th p a b strong em i br h1 h2 h3 span div hr ul ol li small img center".split(" "));
const attrs=new Set("class lang dir style role cellspacing cellpadding border align valign width height bgcolor color alt target rel charset name content aria-hidden title".split(" "));
function link(s:string,origins:string[],anchor=true){
 const u=new URL(s);
 if(u.protocol!=="https:" || u.username || u.password || (!origins.includes(u.origin) && !(anchor && s===u.href && origins.includes(s)))) deny();
}
export function checkMarkup(html:string,origins:string[]){
 const stack:DefaultTreeAdapterMap["node"][]=[parse(html,{onParseError:e=>{
   if(e.code!=="missing-doctype") deny();
 }})];
 while(stack.length){
  const node=stack.pop()!;
  if("data" in node && node.nodeName==="#comment" && !/^(?: |\/?\$|\$[!?])?$/.test(node.data))deny();
  if("childNodes" in node)stack.push(...node.childNodes);
  if(!("tagName" in node)) continue;
  if(!tags.has(node.tagName))deny();
  for(const {name,value} of node.attrs){
   if(node.tagName==="meta" && name==="http-equiv" && value==="Content-Type" &&
      node.attrs.some(a=>a.name==="content" && a.value==="text/html; charset=UTF-8"))continue;
   if((node.tagName==="a" && name==="href") || (node.tagName==="img" && name==="src"))link(value,origins,node.tagName==="a");
   else if(!attrs.has(name) || (name==="style" && /url|expression|@|\\|\/\*|behavior|binding|image-set/i.test(value)))deny();
  }
 }
}
function projectPrefix(ns:string){
 if(!/^[a-z][a-z0-9-]{2,47}$/.test(ns) || ns==="outpost-showcase")deny();
 return "PROJECT_"+ns.toUpperCase().replaceAll("-","_")+"_";
}
function projectPublicKey(ns:string){
 const encoded=process.env[projectPrefix(ns)+"PUBLIC"]?.trim()||deny();
 return Buffer.from(encoded,"base64");
}
export function projectSecret(ns:string,label:"RESEND_KEY"|"SOURCE_URL"|"MAC"){
 const prefix=projectPrefix(ns);
 if(ns===mcpProject && label==="RESEND_KEY")return process.env.RESEND_API_KEY?.trim()||deny();
 if(ns===mcpProject && label==="SOURCE_URL")deny();
 if(ns===showcaseProject && label==="RESEND_KEY")return process.env.SHOWCASE_RESEND_KEY?.trim()||deny();
 return process.env[prefix+label]?.trim()||deny();
}
export async function prepareProject(cfg:Config,id:string,stream:string,input:z.infer<typeof message>){
 if(!cfg.streams.includes(stream))deny();
 if(cfg.slug===mcpProject){
   if(cfg.full_delivery!==false || cfg.streams.length!==1 || stream!=="account" ||
      cfg.origins.length!==1 || cfg.origins[0]!==mcpOrigin ||
      cfg.settings.domains.length!==1 || cfg.settings.domains[0]!=="mail.tgoliveira11.tech" ||
      cfg.settings.defaultFrom.email!==mcpSender || cfg.settings.custom!==false || cfg.settings.replies!==false)deny();
   mcpContent(input);
 }
 const {expiresAt,from,replyTo,kind,...mail}=input;
 if(Date.parse(expiresAt)<=Date.now() || Date.parse(expiresAt)>Date.now()+900000)throw Error("invalid");
 if(mail.html)checkMarkup(mail.html,cfg.origins);
 for(const url of mail.text?.match(/https?:\/\/[^\s<>"]+/ig)??[])link(url,cfg.origins);
 const secret=Buffer.from(projectSecret(cfg.slug,"MAC"),"base64");
 if(secret.length!==32)deny();
 const mac=(...values:unknown[])=>createHmac("sha256",secret).update(JSON.stringify([cfg.slug,...values])).digest("hex");
 const recipient=mac("recipient",mail.to.trim().toLowerCase());
 const fingerprint=mac("request",stream,mail,from,replyTo);
 secret.fill(0);
 const sender=resolveSender(cfg.settings,{from,replyTo});
 const der=projectPublicKey(cfg.slug);
 if("v1-"+createHash("sha256").update(der).digest("hex")!==cfg.key_id||cfg.key_id===productionKeyId)deny();
 const key=createPublicKey({key:der,format:"der",type:"spki"});
 if(key.asymmetricKeyType!=="ml-kem-768")deny();
 const sealer=new MlKem768SealEncryptor(key,cfg.key_id);
 const content={namespace:cfg.slug,id,stream,...(cfg.full_delivery?{live:true}:{}),mail,sender,recipient,expiry:Date.parse(expiresAt)};
 const bytes=Buffer.from(JSON.stringify({...content,signature:sign(cfg.slug,content)}));
 try{
  if(bytes.length>65536)throw Error("invalid");
  const sealed=await sealer.seal(bytes.toString("base64"),{...messageContext(cfg.slug,id),column:"body"});
  return {recipient,fingerprint,sealed};
 }finally{bytes.fill(0)}
}
function sign(namespace:string,value:object){
 const key=Buffer.from(projectSecret(namespace,"MAC"),"base64");
 try{
  if(key.length!==32)deny();
  return createHmac("sha256",key).update("outpost/project-release/v1\0").update(JSON.stringify(value)).digest("hex");
 }finally{key.fill(0)}
}
export function verifyDelivery(raw:unknown,id:string){
 const {signature,...body}=z.strictObject({
  signature:z.string().regex(/^[0-9a-f]{64}$/),namespace:z.string(),id:z.literal(id),
  stream:z.enum(["account","waitlist","incident","emergency","alert"]),live:z.literal(true).optional(),
  mail:z.strictObject({to:z.email(),subject:clean,text:clean.optional(),html:clean.optional(),...evidence}),
  sender:z.strictObject({from:z.strictObject({email:z.email(),name:z.string().optional()}),replyTo:z.email().optional()}),
  recipient:z.string().regex(/^[a-f0-9]{64}$/),expiry:z.int()
 }).parse(raw);
 if(body.expiry<=Date.now() || !timingSafeEqual(Buffer.from(signature),Buffer.from(sign(body.namespace,body))))deny();
 if(body.namespace===mcpProject){
   if(body.live || body.stream!=="account" || body.sender.from.email!==mcpSender || body.sender.replyTo!==undefined)deny();
   mcpContent(body.mail);
 }
 return body;
}
