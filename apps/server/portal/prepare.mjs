import {copyFileSync, mkdirSync, existsSync} from 'node:fs'
const admission = ["resend-events","senders","showcase-mail","bound-admission","secure-auth","commands","transaction","registry","renderer","routing","usage","usage-store","message-responses"].map(name=>"src/"+name+".ts")
for(const file of [...admission,"api/health.js","db/check-access.mjs","src/activation.mjs","src/mcp-keys.ts","src/seal.mjs","provenance/pins.mjs"]){
  if(!existsSync("../"+file)) throw Error("Prepare from the Server workspace")
  mkdirSync("runtime/"+file.split("/")[0],{recursive:true})
  copyFileSync("../"+file, "runtime/"+file)
}
mkdirSync("runtime/mail",{recursive:true})
copyFileSync("../../showcase/mail/render.mjs","runtime/mail/render.mjs")
