// Verify the public, pinned SPKI before promoting it to the Server.
import { serverSealer, productionKeyId } from "../src/seal.mjs";
const response = await fetch("https://outpost-key-broker.vercel.app/api/public-key", {
  redirect:"error", signal:AbortSignal.timeout(10000)
});
if(!response.ok)throw Error("Key service unavailable");
const key=await response.json();
if(key.keyId!==productionKeyId || key.algorithm!=="ML-KEM-768" ||
    key.version!=="v1" || key.encoding!=="spki-der-base64") throw Error("Unexpected service key");
delete process.env.OUTPOST_KEY_CONTEXT;
process.env.OUTPOST_MLKEM_PUBLIC_V1=key.publicKey;
serverSealer();
if(process.argv[2]==="--print-public")process.stdout.write(key.publicKey);
else console.log("PASS broker version, fingerprint and public-only ML-KEM sealer");
