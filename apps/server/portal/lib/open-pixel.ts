import {createHash,createHmac,randomBytes,timingSafeEqual} from "node:crypto";

export const pixelPrefix="https://outpost-server.vercel.app/api/open/";
const purpose="outpost/open-pixel/outpost-showcase-v2/v1\0";

function authenticate(nonce:Buffer) {
  const source=process.env.PROJECT_OUTPOST_SHOWCASE_V2_MAC?.trim()??"";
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

export function makePixel(html:string):{html:string,digest:string} {
  const body=/<\/body\s*>/i.exec(html);
  // Publisher templates are image-free. Never add a second image.
  if(!body || /<img\b/i.test(html))throw Error("Invalid pixel template");
  const nonce=randomBytes(32);
  const token=Buffer.concat([nonce,authenticate(nonce)]).toString("base64url");
  const tag='<img src="'+pixelPrefix+token+'" width="1" height="1" alt="" aria-hidden="true">';
  return {html:html.slice(0,body.index)+tag+html.slice(body.index),digest:digest(token)};
}

export function pixelDigest(token:string):string|null {
  if(!/^[a-zA-Z0-9_-]{86}$/.test(token))return null;
  const bytes=Buffer.from(token,"base64url");
  if(bytes.toString("base64url")!==token ||
     !timingSafeEqual(bytes.subarray(32),authenticate(bytes.subarray(0,32))))return null;
  return digest(token);
}
