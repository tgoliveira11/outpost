import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign, verify, createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

process.chdir(import.meta.dirname);
const output = mkdtempSync(join(tmpdir(),"private-server-"));
console.log(output);
function build(name) {
  if (process.argv[2] === "--check-pair") {
    const id = process.argv[name === "first" ? 3 : 4];
    assert(/^sha256:[a-f0-9]{64}$/.test(id));
    return id;
  }
  const path = join(output,name);
  execFileSync("sh",["build.sh",path],{stdio:"inherit"});
  return readFileSync(path,"utf8").trim();
}
function docker(...args) {
  return execFileSync("docker", args, {encoding:"utf8"}).trim();
}
function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
const isolated = ["run","--rm","--network=none","--read-only","--cap-drop=ALL"];
function inventory(id) {
  return execFileSync("docker",[...isolated,"-i",id,"node","--input-type=module"],
    {input:readFileSync("inventory.mjs")});
}
const first = build("first");
const second = build("second");
const sbom = inventory(first);
assert.deepEqual(inventory(second),sbom);
const {privateKey, publicKey} = generateKeyPairSync("ed25519");
const manifest = Buffer.from(JSON.stringify({first,second,sbom:digest(sbom),
  lock:digest(readFileSync("../package-lock.json")), recipe:digest(readFileSync("Dockerfile"))}));
const signature = sign(null,manifest,privateKey);
assert(verify(null,manifest,publicKey,signature));
assert(!verify(null,Buffer.concat([manifest, Buffer.from("!")]),publicKey,signature));
for (const [name,data] of Object.entries({"sbom.json":sbom,"manifest.json":manifest,
  "manifest.sig":signature,"public.pem":publicKey.export({format:"pem",type:"spki"})})) {
  writeFileSync(join(output,name),data);
}

// A synthetic prior image has the same closed runtime and a distinct config.
const tag = "private-server-" + output.split("-").at(-1).toLowerCase();
const container = docker("create",first);
try {
  const prior = docker("commit","--change","LABEL rehearsal=prior",container);
  assert.notEqual(prior,second);
  try {
    for (const id of [prior,second,prior]) {
      docker("tag",id,tag);
      assert.equal(docker("image","inspect","--format","{{.Id}}",tag),
        docker("image","inspect","--format","{{.Id}}",id));
      docker(...isolated,tag,"node","--conditions=react-server","distribution/runtime.mjs","--smoke");
    }
  } finally {
    docker("image","rm",tag);
  }
} finally {
  docker("rm",container);
}
console.log("Verified normalized contents, local signature and closed runtime rollback",first,second);
