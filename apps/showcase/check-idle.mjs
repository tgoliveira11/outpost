// Offline virtual time only. No browser, live session, database or email provider.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SendWorker } from "../../dist/workers/index.js";

const root = resolve(process.argv[2] ?? ".server-portal");
const read = path => readFileSync(resolve(root, path), "utf8");
const providers = read("src/components/providers.tsx");
const env = read("src/lib/env/secure-auth-from-env.ts");
const client = read("node_modules/next-auth/react/index.js");
const auth = read("node_modules/@tgoliveira/secure-auth/dist/react/index.js");
const settings = read("node_modules/@tgoliveira/secure-auth/dist/next/index.js");
assert.match(env, /"AUTH_SINGLE_ACTIVE_SESSION"\], false/);
assert.match(env, /"AUTH_SESSION_REVOCATION_POLL_SECONDS"\],\s*10,/);
assert.match(settings, /singleActiveSession !== true\) \{\s*return 0/);
assert.match(providers, /<SessionProvider session={initialSession} refetchInterval=\{refetchInterval > 0 \? refetchInterval : undefined\}/);
assert.match(client, /setInterval\(function \(\) \{\s*if \(__NEXTAUTH\._session\) \{\s*__NEXTAUTH\._getSession/);
assert.match(auth, /value\?\.sessionPolicy.singleActiveSession \? .*SingleActiveSessionMonitor/);
assert.match(auth, /status !== "authenticated"/);
assert.match(auth, /window.setInterval\(\(\) => \{\s*void verifySessionStillValid\(\);\s*\}, intervalMs\)/);

// Source-guarded model of recurring callbacks. Excludes mount, focus and events.
// Start just after initial render, count interval boundaries through t = 3600s.
function callbacks(tab, authenticated, singleActive, seconds = 10) {
  let nextAuth = 0, secureAuth = 0;
  for (let t = 1; t <= 3600; t++) {
    if (tab === "closed" || !singleActive || !authenticated || t % seconds) continue;
    nextAuth++;
    secureAuth++;
  }
  return {tab, authenticated, singleActive, nextAuth, secureAuth};
}
for (const tab of ["closed", "visible", "hidden"]) {
  for (const [authenticated, singleActive] of [[true,false],[false,true],[true,true]]) {
    const row = callbacks(tab, authenticated, singleActive);
    assert.equal(row.nextAuth + row.secureAuth,
      tab === "closed" || !authenticated || !singleActive ? 0 : 720);
    console.log(JSON.stringify(row));
  }
}
assert.equal(callbacks("visible", true, true, 300).nextAuth, 12);

// Real SDK loop with synthetic empty repository and virtual zero-duration ticks.
const jobs = [];
let claims = 0;
const worker = new SendWorker({
  clock: {now: () => new Date(0)},
  outbox: {claimBatchForSending: async () => { claims++; return []; }},
  config: {domainValidation: {}, sendBatchSize: 10, staleSendingLeaseMs: 300000},
  telemetry: {gauge: () => {}},
});
const original = globalThis.setTimeout;
try {
  globalThis.setTimeout = (fn,ms) => { jobs.push({fn, ms}); return 0; };
  worker.start();
  worker.start();
  await new Promise(resolve => setImmediate(resolve));
  for (let second = 1; second < 3600; second++) {
    assert.equal(jobs.length, 1);
    const job = jobs.shift();
    assert.equal(job.ms, 1000);
    await job.fn();
  }
  worker.stop();
  await jobs.shift().fn();
  assert.equal(claims, 3600);
} finally {
  globalThis.setTimeout = original;
}
console.log(JSON.stringify({standaloneVirtualHourEmptyClaims:claims}));
