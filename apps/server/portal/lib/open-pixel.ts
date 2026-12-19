import {createHash,createHmac,randomBytes,timingSafeEqual} from "node:crypto";

export const pixelPrefix="https://outpost-server.vercel.app/api/open/";
export const postforgeProject="postforge-showcase";
export type PixelProject="outpost-showcase-v2"|typeof postforgeProject;
const marker="pf.";

function authenticate(nonce:Buffer,project:PixelProject) {
  const purpose="outpost/open-pixel/"+project+"/v1\0";
  const source=(project===postforgeProject ? process.env.PROJECT_POSTFORGE_SHOWCASE_MAC :
    process.env.PROJECT_OUTPOST_SHOWCASE_V2_MAC)?.trim()??"";
  const key=Buffer.from(source,"base64");
  try {
    if(key.length!==32 || key.toString("base64")!==source || !key.some(Boolean))
      throw Error("Pixel unavailable");
    return createHmac("sha256",key).update(purpose).update(nonce).digest();
  } finally { key.fill(0); }
}

function digest(token:string) {
  return createHash("sha256").update(token).digest("hex");
}

export function makePixel(html:string,project:PixelProject="outpost-showcase-v2"):{html:string,digest:string} {
  const body=/<\/body\s*>\s*(?:<\/html\s*>\s*)?$/i.exec(html);
  // Publisher templates are image-free. Never add a second image.
  if((!body && (project!==postforgeProject || !html.trim() || /<html\b|<body\b/i.test(html))) || /<img\b/i.test(html))throw Error("Invalid pixel template");
  const nonce=randomBytes(32);
  const index=body?.index??html.length;
  const token=(project===postforgeProject?marker:"")+Buffer.concat([nonce,authenticate(nonce,project)]).toString("base64url");
  const tag='<img src="'+pixelPrefix+token+'" width="1" height="1" alt="" aria-hidden="true">';
  return {html:html.slice(0,index)+tag+html.slice(index),digest:digest(token)};
}

export function pixelDigest(raw:string,project:PixelProject="outpost-showcase-v2"):string|null {
  if(project===postforgeProject && !raw.startsWith(marker))return null;
  const token=project===postforgeProject?raw.slice(marker.length):raw;
  if(!/^[a-zA-Z0-9_-]{86}$/.test(token))return null;
  const bytes=Buffer.from(token,"base64url");
  if(bytes.toString("base64url")!==token ||
     !timingSafeEqual(bytes.subarray(32),authenticate(bytes.subarray(0,32),project)))return null;
  return digest(raw);
}
