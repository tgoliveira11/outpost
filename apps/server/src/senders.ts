export type Address = {email:string; name?:string};
export type Headers = {from?:Address; replyTo?:string};
export type SenderPolicy = {domains:string[]; defaultFrom:Address; custom:boolean; replies:boolean};

function fail(reason="invalid"):never { throw Error(reason); }
export function domain(value:unknown) {
  if(typeof value!=="string" || value.length>253 || !value.includes(".") ||
    value.split(".").some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) fail();
  return value;
}
function mailbox(value:unknown) {
  if(typeof value!=="string" || value.length>254 || !/^[a-zA-Z0-9_+.-]{1,64}@[^@]+$/.test(value) ||
     /^\.|\.\.|\.@/.test(value)) fail();
  domain(value.split("@")[1]);
  return value;
}
export function address(value:unknown):Address {
  if(!value || typeof value!=="object" || Object.keys(value).some(k=>k!=="name" && k!=="email")) fail();
  const {name,email}=value as Address;
  if(name!==undefined && (typeof name!=="string" || !/^[\p{L}\p{N} ._-]{1,64}$/u.test(name) ||
    name.trim()!==name || Buffer.byteLength(name)>96)) fail();
  return {email:mailbox(email),...(name===undefined?{}:{name})};
}
export function headers(input:Headers):Headers {
  return {...(input.from===undefined?{}:{from:address(input.from)}),
          ...(input.replyTo===undefined?{}:{replyTo:mailbox(input.replyTo)})};
}
export function resolveSender(policy:SenderPolicy,input:Headers) {
  if(!policy?.defaultFrom || !Array.isArray(policy.domains)) fail("unavailable");
  const {from,replyTo}=headers(input);
  const selected=from??address(policy.defaultFrom);
  for(const email of [selected.email,replyTo]) {
    if(email && !policy.domains.includes(email.split("@")[1]!)) fail("forbidden");
  }
  if((from && !policy.custom) || (replyTo && !policy.replies)) fail("forbidden");
  return {from:selected,...(replyTo?{replyTo}:{})};
}
export function providerHeaders(input:Headers) {
  const {from,replyTo}=headers(input);
  if(!from) fail();
  return {from:from.name ? from.name+" <"+from.email+">" : from.email,...(replyTo?{reply_to:replyTo}:{})};
}

// Use only the sealed From address. Never route on Reply-To or caller input.
export function showcaseCredential(from:unknown) {
  switch (address(from).email.split("@")[1]) {
    case "outpost.tgoliveira11.tech": return "SHOWCASE_RESEND_KEY";
    case "mail.tgoliveira11.tech": return "RESEND_API_KEY";
    default: return fail("forbidden");
  }
}
