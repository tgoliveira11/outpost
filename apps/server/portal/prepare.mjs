import {copyFileSync, mkdirSync, existsSync} from 'node:fs'
for(const file of ["api/health.js","db/check-access.mjs","src/activation.mjs","src/mcp-keys.ts","src/seal.mjs","provenance/pins.mjs"]){
  if(!existsSync("../"+file)) throw Error("Prepare from the Server workspace")
  mkdirSync("runtime/"+file.split("/")[0],{recursive:true})
  copyFileSync("../"+file, "runtime/"+file)
}
