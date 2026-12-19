import {createHash} from "node:crypto";
import {Worker, isMainThread, workerData, parentPort} from "node:worker_threads";

type Fields = Record<string,unknown>;
type Bodies = {subject:string; text?:string; html?:string};
export type Manifest = Bodies & {
  format:"outpost-static-1"; id:string; version:number; locale:string; commit:string;
  compiler:string; digest:string; variables:Record<string,{type:"string";maxLength:number}>;
};
const reject = ():never => { throw Error("unprocessable"); };
const unavailable = ():never => { throw Error("unavailable"); };
const validName = (s:string) => /^[a-z][a-z0-9_-]{0,63}$/.test(s) &&
  !Object.hasOwn(Object.prototype,s) && s!=="prototype";
function record(v:unknown): Fields {
  if (!v || typeof v!=="object" || ![null,Object.prototype].includes(Object.getPrototypeOf(v))) reject();
  for (const key of Reflect.ownKeys(v as object)) {
    const d=Object.getOwnPropertyDescriptor(v,key)!;
    if (typeof key!=="string" || !d.enumerable || !("value" in d)) reject();
  }
  return v as Fields;
}
function string(v:unknown,max:number,header=false):string {
  if (typeof v!=="string" || !v.length || v.length>2*max || [...v].length>max ||
      /[\ud800-\udfff\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(v) ||
      (header && /[\r\n\t\u2028\u2029]/.test(v))) return reject();
  return v;
}
function integer(v:unknown,max:number) {
  if (typeof v!=="number" || !Number.isSafeInteger(v) || v<1 || v>max) return reject();
  return v;
}

// RFC 8785 subset for the object, string and safe-integer contract.
export function canonical(v:unknown,depth=0):string {
  if (depth>8) return reject();
  if (typeof v==="string") {
    if (/[\ud800-\udfff]/u.test(v)) reject();
    return JSON.stringify(v);
  }
  if (typeof v==="number" && Number.isSafeInteger(v)) return JSON.stringify(v);
  const obj=record(v);
  return "{"+Object.keys(obj).sort().map(k=>canonical(k,depth+1)+":"+canonical(obj[k],depth+1)).join(",")+"}";
}
export function manifestDigest(input:unknown):string {
  const {digest:_,...body}=record(input);
  const bytes=canonical(body);
  if (Buffer.byteLength(bytes)>131072) reject();
  return createHash("sha256").update(bytes).digest("hex");
}

type Part = string | {slot:string};
function compile(input:unknown,links:readonly string[]) {
  const m=record(input);
  const fields=["id","version","locale","variables","format","subject","html","text","commit","compiler","digest"];
  if (Object.keys(m).some(k=>!fields.includes(k)) || m.format!=="outpost-static-1" ||
      !validName(string(m.id,64)) || !/^[a-z]{2}(-[A-Z]{2})?$/.test(string(m.locale,5)) ||
      !/^[0-9a-f]{40}$/.test(string(m.commit,40)) ||
      !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(string(m.compiler,32)) ||
      !/^[0-9a-f]{64}$/.test(string(m.digest,64)) || (!Object.hasOwn(m,"text")&&!Object.hasOwn(m,"html"))) reject();
  integer(m.version,2147483647);
  const vars=record(m.variables);
  if (Object.keys(vars).length>32) reject();
  for (const [key,value] of Object.entries(vars)) {
    const spec=record(value);
    if (!validName(key) || Object.keys(spec).length!==2 || spec.type!=="string") reject();
    integer(spec.maxLength,2048);
  }
  let nodes=0,slots=0;
  const referenced=new Set<string>();
  function parse(s:string,html=false):Part[] {
    const parts:Part[]=[];
    const stack:string[]=[];
    function add(part:Part) {
      if (++nodes>1024) reject();
      parts.push(part);
    }
    const tokens=html ? /[{}<>]/g : /[{}]/g;
    let i=0;
    while (i<s.length) {
      tokens.lastIndex=i;
      const end=tokens.exec(s)?.index ?? s.length;
      if (end>i) {
        const literal=s.slice(i,end);
        if (stack.at(-1)==="ul" && literal.trim()) reject();
        add(literal);
        i=end;
        continue;
      }
      if (s.startsWith("{{",i)) {
        const endSlot=s.indexOf("}}",i+2);
        if (endSlot<0 || ++slots>256 || stack.at(-1)==="ul") reject();
        const slot=s.slice(i+2,endSlot);
        if (!Object.hasOwn(vars,slot)) reject();
        referenced.add(slot);
        add({slot});
        i=endSlot+2;
        continue;
      }
      if (!html || s[i]!=="<") reject();
      const close=s.indexOf(">",i);
      if (close<0) reject();
      const tag=s.slice(i,close+1);
      i=close+1;
      const anchor=/^<a href="(https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._~/-]*)">$/.exec(tag);
      if (anchor) {
        const href=anchor[1]!;
        if (!links.includes(href) || !URL.canParse(href) || new URL(href).href!==href ||
            stack.length>=16 || stack.at(-1)==="ul") reject();
        const endAnchor=s.indexOf("</a>",i);
        const label=s.slice(i,endAnchor);
        if (endAnchor<0 || !/[\p{L}\p{N}]/u.test(label) || /[<>{}&\u200b-\u200f]/.test(label)) reject();
        add(tag); add(label); add("</a>");
        i=endAnchor+4;
        continue;
      }
      const match=/^<(\/?)(p|strong|em|ul|li|br)>$/.exec(tag);
      if (!match) return reject();
      const name=match[2]!;
      if (match[1]) {
        if (stack.pop()!==name) reject();
      } else {
        if ((name==="li")!==(stack.at(-1)==="ul") || stack.length>=16 ||
            (["p","ul"].includes(name) && stack.some(t=>["em","strong","p"].includes(t)))) reject();
        if (name!=="br") stack.push(name);
      }
      add(tag);
    }
    if (stack.length) reject();
    return parts;
  }
  const subject=parse(string(m.subject,200,true));
  const html=Object.hasOwn(m,"html")?parse(string(m.html,65536),true):undefined;
  const text=Object.hasOwn(m,"text")?parse(string(m.text,65536)):undefined;
  if (referenced.size!==Object.keys(vars).length || manifestDigest(m)!==m.digest) reject();
  return {subject,html,text,manifest:m as Manifest};
}
export function validateManifest(input:unknown,approvedLinks:readonly string[]=[]):Manifest {
  return compile(input,approvedLinks).manifest;
}
const escape=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  .replaceAll('"',"&quot;").replaceAll("'","&#39;");
export function renderTemplate(input:unknown,values:unknown,approvedLinks:readonly string[]=[]):Bodies {
  const start=performance.now();
  const {manifest,subject,html,text}=compile(input,approvedLinks);
  const vars=record(values);
  const spec=manifest.variables;
  if (Object.keys(vars).length!==Object.keys(spec).length) reject();
  for (const [k,v] of Object.entries(vars)) {
    if (!Object.hasOwn(spec,k)) reject();
    string(v,spec[k]!.maxLength);
  }
  let remaining=65536;
  function expand(parts:Part[],markup=false) {
    let result="";
    for (const p of parts) {
      if (performance.now()-start>=50) unavailable();
      const value=typeof p==="string"?p:markup?escape(vars[p.slot] as string):vars[p.slot] as string;
      remaining-=Buffer.byteLength(value);
      if (remaining<0) reject();
      result+=value;
    }
    return result;
  }
  const output:Bodies={subject:string(expand(subject),200,true)};
  if (html) output.html=expand(html,true);
  if (text) output.text=expand(text);
  if (performance.now()-start>=50) unavailable();
  return output;
}

// JSON data only. No executable consumer input or inherited environment.
const task="outpost-static-1:render";
if (!isMainThread && workerData===task && parentPort) {
  parentPort.once("message",({input,values,approvedLinks})=>{
    try { parentPort!.postMessage({body:renderTemplate(input,values,approvedLinks)}); }
    catch (error) { parentPort!.postMessage({invalid:error instanceof Error && error.message==="unprocessable"}); }
  });
  parentPort.postMessage("ready");
}
let active=0;
export async function renderIsolated(input:unknown,values:unknown,approvedLinks:readonly string[]=[]):Promise<Bodies> {
  if (active>=4) return unavailable();
  active++;
  let thread:Worker|undefined;
  let timer:NodeJS.Timeout|undefined;
  try {
    const worker=thread=new Worker(new URL(import.meta.url),{workerData:task,env:{},execArgv:[],
      resourceLimits:{maxOldGenerationSizeMb:32,maxYoungGenerationSizeMb:8}});
    return await new Promise<Bodies>((resolve,fail)=>{
      const abort=()=>fail(Error("unavailable"));
      timer=setTimeout(abort,2000);
      worker.once("error",abort);
      worker.once("exit",abort);
      worker.once("message",ready=>{
        if (ready!=="ready") return abort();
        clearTimeout(timer);
        timer=setTimeout(abort,50);
        worker.once("message",result=>result.body ? resolve(result.body) :
          fail(Error(result.invalid?"unprocessable":"unavailable")));
        try { worker.postMessage({input,values,approvedLinks}); } catch { abort(); }
      });
    });
  } catch (error) {
    throw Error(error instanceof Error && error.message==="unprocessable"?"unprocessable":"unavailable");
  } finally {
    clearTimeout(timer);
    if (thread) await thread.terminate().catch(()=>{});
    active--;
  }
}
