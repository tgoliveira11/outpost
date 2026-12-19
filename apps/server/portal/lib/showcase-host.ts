import {createHmac} from "node:crypto";
import {Pool} from "pg";
import postgres from "postgres";
import {drizzle} from "drizzle-orm/postgres-js";
import {authSchema} from "@tgoliveira/secure-auth/drizzle/schema";
import {showcaseMail} from "../runtime/src/showcase-mail.ts";
import {productionKeyId} from "../runtime/src/seal.mjs";
import {showcaseActivation} from "../runtime/src/activation.mjs";

const deny = ():never => {throw Error("Showcase unavailable")};
function required(key:string) {return process.env[key]?.trim() || deny()}
function secret(key:string) {
  const value = required(key);
  const bytes = Buffer.from(value,"base64");
  return bytes.length === 32 && bytes.toString("base64") === value ? bytes : deny();
}
function url(key:string, username:string) {
  const u = new URL(required(key));
  if (!["postgresql:","postgres:"].includes(u.protocol) || !u.hostname.endsWith(".neon.tech") ||
      u.pathname !== "/outpost_server" || u.username !== username || !u.password) deny();
  u.search = "";
  return u.href;
}
function pool(key:string,username:string){
  const db = new Pool({connectionString:url(key,username),ssl:{rejectUnauthorized:true},
    max:3,connectionTimeoutMillis:5000,statement_timeout:5000,idleTimeoutMillis:10000});
  db.on("error",()=>console.error("Showcase database unavailable"));
  return db;
}

export function enabled() {
  return process.env.VERCEL_ENV==="production" && process.env.OUTPOST_SHOWCASE_MAIL==="enabled" &&
    showcaseActivation(productionKeyId);
}
export async function connectShowcase() {
  if (!enabled()) deny();
  const admin = required("SERVER_ADMIN_EMAIL").toLowerCase();
  const serviceAccountId = required("SHOWCASE_SERVICE_ID");
  const recipient = secret("SHOWCASE_RECIPIENT_KEY"), account = secret("SHOWCASE_ACCOUNT_KEY");
  const command = secret("SHOWCASE_COMMAND_KEY"), domainKey = secret("SHOWCASE_DOMAIN_KEY");
  if (new Set([recipient,account,command,domainKey].map(k=>k.toString("hex"))).size !== 4) deny();
  const app = pool("DATABASE_URL","outpost_server_app");
  const verifier = postgres(url("SECURE_AUTH_DATABASE_URL","outpost_verifier"),{ssl:"verify-full",max:2,prepare:false,connect_timeout:5,idle_timeout:10,onnotice:()=>{}});
  const close = () => Promise.all([app.end(),verifier.end()]);
  try {
    // Conservative per-instance guard in addition to a dedicated shared gateway limit.
    let minute = -1, attempts = 0, accepted = 0;
    const mail = await showcaseMail({
      authority:[{app:{name:"Outpost Server",slug:"outpost-server",baseUrl:"https://outpost-server.vercel.app"},
        db:drizzle(verifier,{schema:authSchema}), auth:{afterLoginPath:"/admin",requireEmailVerificationBeforeSignIn:true,
          nextAuthSecret:required("NEXTAUTH_SECRET"),twoFactorEncryptionKey:required("TWO_FACTOR_SECRET_ENCRYPTION_KEY")},
        webauthn:{rpId:"outpost-server.vercel.app",rpName:"Outpost Server",origin:"https://outpost-server.vercel.app"},email:{from:"server@mail.tgoliveira11.tech",provider:{async send(){deny()}}},admin:{enabled:false},apiKeys:{enabled:true}},
        app, async stage=>{
          const now = Math.floor(Date.now()/60000);
          if (minute !== now) { minute=now; attempts=accepted=0 }
          return stage==="source" ? ++attempts<=30 : ++accepted<=10;
        }],
      admin,enabled,serviceAccountId,tenantId:"tgoliveira11",applicationId:"outpost-showcase",
      environment:"production",namespace:"outpost-showcase",sender:"server@mail.tgoliveira11.tech",
      account:"outpost-showcase",domainKey,keys:{current:"v1",get:v=>v==="v1"?command:undefined},
      destination:mailbox=>({
        recipientMac:createHmac("sha256",recipient).update("recipient\0"+mailbox).digest("hex"),
        accountMac:createHmac("sha256",account).update("account\0"+mailbox).digest("hex")
      })
    });
    return {mail,close};
  } catch {await close();return deny()}
}
